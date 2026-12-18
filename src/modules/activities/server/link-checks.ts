// Links das redes no servidor (#742, ADR 0027): cifra cada link com o contexto da linha antes de gravar e decifra na
// leitura. Quem pode ler, o registro da leitura e o limite por hora ficam no banco; aqui só a cifra e os erros.
import "server-only";
import { z } from "zod";
import { decryptField, encryptField } from "@/server/crypto";
import { log as appLog, type Logger } from "@/server/log";
import { linkCipherRow } from "../domain/link-checks";

export type LinksClient = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;
};
type Cipher = (value: string, context: { table: string; column: string; rowId: string }) => Promise<string>;
type Deps = { log: Logger; encrypt: Cipher; decrypt: Cipher };
const defaultDeps: Deps = { log: appLog, encrypt: encryptField, decrypt: decryptField };
const context = (rowId: string) => ({ table: "activity_response_links", column: "url_enc", rowId });

export type LinkError = "forbidden" | "invalid" | "failed";

function errorOf(code: string | undefined): LinkError {
  return code === "42501" ? "forbidden" : code === "22023" ? "invalid" : "failed";
}

/** Grava ou troca os links da própria pessoa (só com a resposta em "fazendo"; o banco confere). */
export async function saveActivityLinks(
  client: LinksClient,
  input: { activityId: string; userId: string; links: Readonly<Record<string, string>> },
  deps: Deps = defaultDeps,
): Promise<{ ok: true } | { ok: false; error: LinkError }> {
  const sealed = Object.fromEntries(
    await Promise.all(
      Object.entries(input.links).map(async ([network, url]) => [network, await deps.encrypt(url, context(linkCipherRow(input.activityId, input.userId, network)))] as const),
    ),
  );
  const { error } = await client.rpc("set_activity_links", { p_activity: input.activityId, p_links: sealed });
  if (!error) return { ok: true };
  const reason = errorOf(error.code);
  if (reason === "failed") deps.log.error("activity_links_save_failed", { reason: error.code ?? "unknown" });
  return { ok: false, error: reason };
}

const rowsSchema = z.array(z.object({ network: z.string(), url_enc: z.string() }));

/** Os links de uma resposta, para a própria pessoa ou para quem confirma (o banco registra e limita a leitura). */
export async function readResponseLinks(
  client: LinksClient,
  activityId: string,
  personId: string,
  deps: Deps = defaultDeps,
): Promise<{ ok: true; links: { network: string; url: string | null }[] } | { ok: false; error: "forbidden" | "limit" | "failed" }> {
  const { data, error } = await client.rpc("activity_response_links_for", { p_activity: activityId, p_person: personId });
  if (error) {
    if (error.code === "42501") return { ok: false, error: "forbidden" };
    if (error.code === "54000") return { ok: false, error: "limit" };
    deps.log.error("activity_links_read_failed", { reason: error.code ?? "unknown" });
    return { ok: false, error: "failed" };
  }
  const rows = rowsSchema.safeParse(data);
  if (!rows.success) {
    deps.log.error("activity_links_read_failed", { reason: "shape" });
    return { ok: false, error: "failed" };
  }
  const links = await Promise.all(
    rows.data.map(async (row) => {
      const url = await deps.decrypt(row.url_enc, context(linkCipherRow(activityId, personId, row.network))).catch(() => {
        deps.log.warn("activity_links_decrypt_failed", { network: row.network });
        return null;
      });
      return { network: row.network, url };
    }),
  );
  return { ok: true, links };
}
