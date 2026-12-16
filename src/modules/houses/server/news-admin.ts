// Publicar, arquivar e listar novidades (#307), com o cliente da sessão (R14). Só composição: quem decide é o banco
// (`publish_news` e `archive_news` conferem o escopo de gestor e, na de casa, o líder dela; R15, ADR 0022). Só o código curto do erro sobe, nunca a mensagem.
import "server-only";
import { z } from "zod";
import { range, readAllPages } from "@/lib/read-pages";
import type { HouseClient } from "../types";

export type NewsAdminError = "invalid" | "forbidden" | "failed";

function errorOf(error: unknown): NewsAdminError {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  if (code === "42501") return "forbidden";
  if (code === "22023") return "invalid";
  return "failed";
}

const publishInput = z.strictObject({
  unitId: z.uuid(),
  title: z.string().min(1).max(80),
  body: z.string().min(1).max(280),
  link: z.string().max(300).nullable(),
  expiresAt: z.string().nullable(),
  houseKey: z.string().regex(/^[a-z0-9-]{1,40}$/).nullable(),
});

export async function publishNews(client: HouseClient, input: unknown): Promise<{ ok: true; id: string } | { ok: false; error: NewsAdminError }> {
  const parsed = publishInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { unitId, title, body, link, expiresAt, houseKey } = parsed.data;
  const { data, error } = await client.rpc("publish_news", {
    p_unit: unitId,
    p_title: title,
    p_body: body,
    p_link: link,
    p_expires_at: expiresAt,
    p_house: houseKey,
  });
  if (error) return { ok: false, error: errorOf(error) };
  const id = z.uuid().safeParse(data);
  return id.success ? { ok: true, id: id.data } : { ok: false, error: "failed" };
}

export async function archiveNews(client: HouseClient, input: unknown): Promise<{ ok: true } | { ok: false; error: NewsAdminError }> {
  const parsed = z.strictObject({ id: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { error } = await client.rpc("archive_news", { p_id: parsed.data.id });
  return error ? { ok: false, error: errorOf(error) } : { ok: true };
}

const roleRows = z.array(z.object({ unit: z.object({ id: z.string(), path: z.string() }) }));
const unitRows = z.array(z.object({ id: z.string(), name: z.string(), path: z.string() }));

/** Só conforto: a unidade do papel de gestor e as de baixo. O banco recusa o resto. Falha na leitura: lista vazia. */
export async function readNewsUnits(client: HouseClient, userId: string): Promise<{ id: string; name: string }[]> {
  const roles = await client
    .from("role_assignments")
    .select("unit:units!inner(id,path)")
    .eq("profile_id", userId)
    .eq("role", "manager")
    .is("revoked_at", null);
  const mine = roles.error ? null : roleRows.safeParse(roles.data);
  if (!mine?.success || mine.data.length === 0) return [];
  // Só as ativas: `publish_news` recusa a arquivada, e a mensagem de "sem permissão" enganaria.
  // Por páginas (#685): cada equipe é uma linha de `units`, e o PostgREST corta a resposta sem avisar.
  const all = await readAllPages((from, to) =>
    range(client.from("units").select("id,name,path").eq("status", "active").order("path", { ascending: true }).order("id", { ascending: true }), from, to),
  );
  const rows = all.error ? null : unitRows.safeParse(all.data);
  if (!rows?.success) return [];
  const roots = mine.data.map((row) => row.unit.path);
  return rows.data
    .filter((unit) => roots.some((root) => unit.path === root || unit.path.startsWith(`${root}.`)))
    .map(({ id, name }) => ({ id, name }));
}

const leaderRows = z.array(z.object({ house_key: z.string(), unit: z.object({ id: z.string(), name: z.string(), status: z.string() }) }));

export type HouseLeaderTarget = { unitId: string; unitName: string; houseKey: string };

/**
 * Onde o líder de casa publica (ADR 0022): a casa dele, na unidade do papel. Só conforto, o banco recusa o resto. Os
 * próprios papéis, lidos pela RLS de `role_assignments`; só unidades ativas. Falha na leitura: lista vazia.
 */
export async function readHouseLeaderTargets(client: HouseClient, userId: string): Promise<HouseLeaderTarget[]> {
  const { data, error } = await client
    .from("role_assignments")
    .select("house_key, unit:units!inner(id,name,status)")
    .eq("profile_id", userId)
    .eq("role", "house_coordinator")
    .is("revoked_at", null);
  const rows = error ? null : leaderRows.safeParse(data);
  if (!rows?.success) return [];
  return rows.data
    .filter((row) => row.unit.status === "active")
    .map((row) => ({ unitId: row.unit.id, unitName: row.unit.name, houseKey: row.house_key }));
}

const newsRows = z.array(
  z.object({
    id: z.string(),
    unit_id: z.string(),
    unit_name: z.string(),
    house_key: z.string().nullable(),
    title: z.string(),
    published_at: z.string(),
    expires_at: z.string().nullable(),
  }),
);

export type ManagedNews = {
  id: string;
  unitId: string;
  unitName: string;
  houseKey: string | null;
  title: string;
  publishedAt: string;
  expiresAt: string | null;
};

/** Quantas a tela mostra; `list_managed_news` devolve uma a mais só para dizer que há mais. */
export const managedNewsShown = 50;

/** O recorte da coordenação escolhida (#661): a unidade e as de baixo, ou a casa na unidade. */
export type NewsScope = { unitId: string; houseKey: string | null };

/**
 * As novidades no ar que a pessoa pode arquivar (função `list_managed_news`, recortada por `app.manages_news`): as da
 * unidade do gestor e das de baixo, e as da casa do líder na unidade dele (ADR 0022). O recorte do escopo vai para o
 * banco, antes do limite (#685): filtrado aqui, depois das 50, um escopo podia aparecer vazio. Não é a leitura dos
 * membros, que não mostra o que o gestor publicou numa equipe onde não é membro.
 */
export async function readManagedNews(client: HouseClient, scope: NewsScope | null): Promise<{ news: ManagedNews[]; more: boolean }> {
  const args = scope ? { p_unit: scope.unitId, ...(scope.houseKey ? { p_house: scope.houseKey } : {}) } : {};
  const { data, error } = await client.rpc("list_managed_news", args);
  const rows = error ? null : newsRows.safeParse(data);
  if (!rows?.success) return { news: [], more: false };
  return {
    news: rows.data.slice(0, managedNewsShown).map((row) => ({
      id: row.id,
      unitId: row.unit_id,
      unitName: row.unit_name,
      houseKey: row.house_key,
      title: row.title,
      publishedAt: row.published_at,
      expiresAt: row.expires_at,
    })),
    more: rows.data.length > managedNewsShown,
  };
}
