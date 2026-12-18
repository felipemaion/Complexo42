// Links das redes no servidor (#742, ADR 0027): cifra cada link com o contexto da linha antes de gravar e decifra na
// leitura. Quem pode ler, o registro da leitura e o limite por hora ficam no banco; aqui só a cifra e os erros.
import "server-only";
import { z } from "zod";
import { decryptField, encryptField } from "@/server/crypto";
import { log as appLog, type Logger } from "@/server/log";
import { linkCipherRow } from "../domain/link-checks";

export type LinksClient = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};
/** O código do erro do PostgREST, sem confiar na forma. */
const codeOf = (error: unknown): string | undefined => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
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
  if (error === null || error === undefined) return { ok: true };
  const reason = errorOf(codeOf(error));
  if (reason === "failed") deps.log.error("activity_links_save_failed", { reason: codeOf(error) ?? "unknown" });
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
  if (error !== null && error !== undefined) {
    if (codeOf(error) === "42501") return { ok: false, error: "forbidden" };
    if (codeOf(error) === "54000") return { ok: false, error: "limit" };
    deps.log.error("activity_links_read_failed", { reason: codeOf(error) ?? "unknown" });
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

const mineSchema = z
  .object({ networks: z.array(z.string()), return_reason: z.string().nullable(), links: rowsSchema })
  .nullable();

/**
 * O que a pessoa vê na própria atividade com pedido de links: as redes, o motivo da última devolução e os links que já
 * mandou, decifrados (a própria leitura não é registrada). Sem pedido ou com falha, nulo.
 */
export async function readMyActivityLinks(
  client: LinksClient,
  activityId: string,
  userId: string,
  deps: Deps = defaultDeps,
): Promise<{ networks: string[]; returnReason: string | null; links: Record<string, string> } | null> {
  const { data, error } = await client.rpc("my_activity_links", { p_activity: activityId });
  if (error !== null && error !== undefined) {
    deps.log.error("activity_links_read_failed", { reason: codeOf(error) ?? "unknown" });
    return null;
  }
  const parsed = mineSchema.safeParse(data);
  if (!parsed.success || parsed.data === null) return null;
  const opened = await Promise.all(
    parsed.data.links.map(async (row) => {
      const url = await deps.decrypt(row.url_enc, context(linkCipherRow(activityId, userId, row.network))).catch(() => null);
      return url === null ? null : ([row.network, url] as [string, string]);
    }),
  );
  return {
    networks: parsed.data.networks,
    returnReason: parsed.data.return_reason,
    links: Object.fromEntries(opened.filter((pair) => pair !== null)),
  };
}

/** As redes que a atividade pede, para a fila de quem confirma. Sem pedido ou com falha, vazio (a fila segue sem links). */
export async function readActivityLinkNetworks(client: LinksClient, activityId: string): Promise<string[]> {
  const { data, error } = await client.rpc("activity_link_networks", { p_activity: activityId });
  if (error !== null && error !== undefined) return [];
  const parsed = z.array(z.string()).nullable().safeParse(data);
  return parsed.success ? (parsed.data ?? []) : [];
}
