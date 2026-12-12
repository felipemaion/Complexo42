// Portfólio no servidor (#70). JWT da pessoa (R14): a RLS decide quem lê e quem escreve. O link é cifrado aqui
// (ADR 0003) e nunca vai para log (R11).
import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { decryptField, encryptField } from "@/server/crypto";
import { log as appLog, type Logger } from "@/server/log";
import { linkView, maxPortfolioItems, portfolioKinds, type LinkView, type PortfolioItemInput, type PortfolioKind } from "../domain/portfolio";

type Result = PromiseLike<{ data: unknown; error: { code?: string } | null }>;
export type PortfolioClient = {
  from(table: "portfolio_items"): {
    select(columns: string): { eq(column: "profile_id", value: string): { order(column: "position"): Result } };
    insert(row: { id: string; profile_id: string; url_enc: string; kind: PortfolioKind; title: string; position: number }): Result;
    delete(): { eq(column: "id", value: string): { eq(column: "profile_id", value: string): { select(columns: "id"): Result } } };
  };
};

export type PortfolioItem = { id: string; title: string; kind: PortfolioKind; position: number; view: LinkView | null };
type Deps = { log: Logger; encrypt: typeof encryptField; decrypt: typeof decryptField };
const defaultDeps: Deps = { log: appLog, encrypt: encryptField, decrypt: decryptField };

const rowsSchema = z.array(
  z.object({ id: z.uuid(), url_enc: z.string(), kind: z.enum(portfolioKinds), title: z.string(), position: z.number().int() }),
);
const context = (rowId: string) => ({ table: "portfolio_items", column: "url_enc", rowId });
const reason = (error: { code?: string }) => error.code?.slice(0, 16) ?? "unknown";

/** Os itens de uma pessoa, na ordem. Vazio para quem a RLS não deixa ver. `null`: a leitura falhou. */
export async function listPortfolio(client: PortfolioClient, profileId: string, deps: Deps = defaultDeps): Promise<PortfolioItem[] | null> {
  const { data, error } = await client.from("portfolio_items").select("id, url_enc, kind, title, position").eq("profile_id", profileId).order("position");
  const rows = error ? null : rowsSchema.safeParse(data);
  if (!rows?.success) {
    deps.log.error("portfolio_read_failed", { reason: error ? reason(error) : "unexpected_shape" });
    return null;
  }
  return Promise.all(
    rows.data.map(async ({ url_enc, ...item }) => {
      const url = await deps.decrypt(url_enc, context(item.id)).catch(() => {
        deps.log.warn("portfolio_decrypt_failed");
        return null;
      });
      return { ...item, view: url === null ? null : linkView(url) };
    }),
  );
}

export async function addPortfolioItem(
  client: PortfolioClient,
  userId: string,
  item: PortfolioItemInput,
  deps: Deps = defaultDeps,
): Promise<"done" | "limit" | "failed"> {
  const current = await listPortfolio(client, userId, deps);
  if (current === null) return "failed";
  const taken = new Set(current.map((c) => c.position));
  const position = Array.from({ length: maxPortfolioItems }, (_, i) => i + 1).find((p) => !taken.has(p));
  if (position === undefined) return "limit";
  const id = randomUUID();
  const { error } = await client
    .from("portfolio_items")
    .insert({ id, profile_id: userId, url_enc: await deps.encrypt(item.url, context(id)), kind: item.kind, title: item.title, position });
  if (!error) return "done";
  // 23505: outra aba ocupou a posição agora.
  if (error.code === "23505") return "limit";
  deps.log.error("portfolio_add_failed", { reason: reason(error) });
  return "failed";
}

/** `false` se nada foi apagado (item de outra pessoa ou já removido) ou a gravação falhou. */
export async function removePortfolioItem(client: PortfolioClient, userId: string, itemId: unknown, deps: Deps = defaultDeps): Promise<boolean> {
  const id = z.uuid().safeParse(itemId);
  if (!id.success) return false;
  const { data, error } = await client.from("portfolio_items").delete().eq("id", id.data).eq("profile_id", userId).select("id");
  if (error) {
    deps.log.error("portfolio_remove_failed", { reason: reason(error) });
    return false;
  }
  return Array.isArray(data) && data.length === 1;
}
