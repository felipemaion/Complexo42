// Trilha da série inicial (#762, ADR 0029 §4 e §5). Aqui se valida e se cifra; quem decide é o banco. Links e análise são
// cifrados com o contexto da linha (R13): um valor copiado de outra pessoa não decifra.
import "server-only";
import { z } from "zod";
import { instance } from "@config/instance";
import { parseActivityLinks, type LinkNetwork } from "@/modules/activities";
import { lookupOwn } from "@/lib/lookup-own";
import { decryptField, encryptField } from "@/server/crypto";
import type { HouseClient } from "../types";

type Cipher = (value: string, context: { table: string; column: string; rowId: string }) => Promise<string>;
type Deps = { encrypt: Cipher; decrypt: Cipher; networks: readonly LinkNetwork[] };
const defaults: Deps = { encrypt: encryptField, decrypt: decryptField, networks: instance.linkChecks.networks };

const linkContext = (userId: string, network: string) => ({ table: "series_trail_links", column: "url_enc", rowId: `${userId}_${network}` });
const analysisContext = (userId: string) => ({ table: "series_trail_items", column: "analysis_enc", rowId: userId });

const trail = instance.series.trail;
const columns = z
  .array(z.string().refine((key) => Object.hasOwn(trail.columns, key)))
  .max(3)
  .refine((list) => new Set(list).size === list.length);
// O formulário manda a quebra de linha como \r\n, e o campo a conta como um caractere: aqui também (como em `parseMessageText`).
const analysis = z
  .string()
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .refine((value) => value !== "" && [...value].length <= trail.analysisMax);
const profileReason = z.string().refine((key) => Object.hasOwn(trail.profileReasons, key));

export type SeriesTrailError = "invalid" | "forbidden" | "state" | "failed";
export type SeriesTrailResult = { ok: true } | { ok: false; error: SeriesTrailError };

const errors: Readonly<Record<string, SeriesTrailError>> = { "42501": "forbidden", "22023": "invalid", C8103: "state" };
const invalid: SeriesTrailResult = { ok: false, error: "invalid" };

function outcome(error: unknown): SeriesTrailResult {
  if (!error) return { ok: true };
  const code = typeof error === "object" ? String((error as { code?: unknown }).code) : "";
  return { ok: false, error: lookupOwn(errors, code) ?? "failed" };
}

/** O valor do item, já validado e cifrado; nulo se a entrada não serve. */
async function sealed(userId: string, item: string, value: unknown, deps: Deps): Promise<unknown> {
  if (item === "columns") return columns.safeParse(value).data ?? null;
  if (item === "old_profile") return profileReason.safeParse(value).data ?? null;
  if (item === "analysis") {
    const text = analysis.safeParse(value);
    return text.success ? deps.encrypt(text.data, analysisContext(userId)) : null;
  }
  if (item !== "networks" || typeof value !== "object" || value === null) return null;
  const keys = deps.networks.map((n) => n.key);
  const parsed = parseActivityLinks(value as Record<string, string | undefined>, keys, deps.networks);
  if (!parsed.ok) return null;
  const links = Object.entries(parsed.links).map(async ([key, url]) => [key, await deps.encrypt(url, linkContext(userId, key))] as const);
  return Object.fromEntries(await Promise.all(links));
}

/** Salva um item da própria trilha e, com `deliver`, entrega. */
export async function saveSeriesItem(
  client: HouseClient,
  input: { userId: string; item: string; value: unknown; deliver: boolean },
  deps: Deps = defaults,
): Promise<SeriesTrailResult> {
  const value = await sealed(input.userId, input.item, input.value, deps);
  if (value === null) return invalid;
  const { error } = await client.rpc("save_series_item", { p_item: input.item, p_value: value, p_deliver: input.deliver });
  return outcome(error);
}

const row = z.object({
  due_at: z.string(),
  final_at: z.string(),
  video_url: z.string().nullable(),
  items: z.array(
    z.object({
      item: z.string(),
      status: z.enum(["doing", "delivered", "approved", "returned"]),
      return_reason: z.string().nullable(),
      columns: z.array(z.string()).nullable(),
      analysis_enc: z.string().nullable(),
      profile_reason: z.string().nullable(),
      keep_until: z.string().nullable(),
    }),
  ),
  links: z.array(z.object({ network: z.string(), url_enc: z.string() })),
});

async function open(data: unknown, userId: string, deps: Pick<Deps, "decrypt">) {
  const parsed = row.safeParse(data);
  if (!parsed.success) return null;
  const { items, links, due_at, final_at, video_url } = parsed.data;
  return {
    dueAt: due_at,
    finalAt: final_at,
    videoUrl: video_url,
    items: await Promise.all(
      items.map(async (i) => ({
        item: i.item,
        status: i.status,
        returnReason: i.return_reason,
        columns: i.columns ?? [],
        analysis: i.analysis_enc ? await deps.decrypt(i.analysis_enc, analysisContext(userId)).catch(() => null) : null,
        profileReason: i.profile_reason,
        /** Quando a etapa não conferida é apagada; nulo no confirmado e nas colunas. */
        keepUntil: i.keep_until,
      })),
    ),
    links: await Promise.all(
      links.map(async (l) => ({ network: l.network, url: await deps.decrypt(l.url_enc, linkContext(userId, l.network)).catch(() => null) })),
    ),
  };
}

export type SeriesTrail = NonNullable<Awaited<ReturnType<typeof open>>>;

/** A própria trilha; nulo fora dela. */
export async function readMySeriesTrail(client: HouseClient, userId: string, deps: Pick<Deps, "decrypt"> = defaults): Promise<SeriesTrail | null> {
  const { data, error } = await client.rpc("my_series_trail", {});
  return error ? null : open(data, userId, deps);
}

/** A trilha de outra pessoa, para quem confirma (o banco confere, registra a leitura e limita). */
export async function readSeriesTrail(client: HouseClient, personId: string, deps: Pick<Deps, "decrypt"> = defaults): Promise<SeriesTrail | null> {
  if (!z.guid().safeParse(personId).success) return null;
  const { data, error } = await client.rpc("series_trail_for", { p_person: personId });
  return error ? null : open(data, personId, deps);
}

/** Confirma (`reason` nulo) ou devolve um item entregue. */
export async function reviewSeriesItem(client: HouseClient, personId: unknown, item: unknown, reason: unknown): Promise<SeriesTrailResult> {
  const person = z.guid().safeParse(personId);
  const known = reason === null || (typeof reason === "string" && Object.hasOwn(trail.returnReasons, reason));
  if (!person.success || typeof item !== "string" || !known) return invalid;
  const { error } = await client.rpc("review_series_item", { p_person: person.data, p_item: item, p_reason: reason });
  return outcome(error);
}

/** O vídeo da análise da pessoa (um por pessoa); vazio apaga. */
export async function setSeriesVideo(client: HouseClient, personId: unknown, url: unknown): Promise<SeriesTrailResult> {
  const person = z.guid().safeParse(personId);
  if (!person.success || typeof url !== "string") return invalid;
  const { error } = await client.rpc("set_series_video", { p_person: person.data, p_url: url.trim() || null });
  return outcome(error);
}

const pendingRow = z.array(
  z.object({ profile_id: z.string(), delivered: z.number(), overdue: z.boolean(), has_video: z.boolean(), erase_at: z.string().nullable() }),
);

export type SeriesPending = { delivered: number; overdue: boolean; hasVideo: boolean; eraseAt: string | null };

/** Quem está na primeira série e quem lê pode conferir: o que espera confirmação, atraso, vídeo e o próximo apagamento. */
export async function readSeriesPending(client: HouseClient, house: string, unitId: string): Promise<ReadonlyMap<string, SeriesPending>> {
  const { data, error } = await client.rpc("series_trail_pending_in", { p_house: house, p_unit: unitId });
  const parsed = pendingRow.safeParse(data);
  return new Map(
    error || !parsed.success ? [] : parsed.data.map((r) => [r.profile_id, { delivered: r.delivered, overdue: r.overdue, hasVideo: r.has_video, eraseAt: r.erase_at }]),
  );
}
