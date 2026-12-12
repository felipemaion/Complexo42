// Leitor das novidades da página inicial (#307, ADR 0022), com o cliente da sessão. A função `unread_news` do banco
// recorta pelo nível e pela casa da pessoa, tira as arquivadas, as vencidas e as já lidas, e devolve as 5 mais novas;
// aqui só se confere a forma. `mark_news_read` grava a leitura da própria pessoa. Só o código do erro sobe, nunca a
// mensagem do banco.
import "server-only";
import { z } from "zod";
import { log } from "@/server/log";
import { newsFeedLimit, type NewsItem } from "../domain/news-feed";
import type { HouseClient } from "../types";
import { readTransferWindow } from "./houses";
import { withDbDigest } from "@/server/db-error";

/** O teto pedido ao banco. */
export const newsLimit = newsFeedLimit;

const rows = z.array(
  z.object({
    id: z.string().min(1),
    title: z.string(),
    body: z.string(),
    link: z.string().nullable(),
    published_at: z.string(),
  }),
);

function errorCode(error: unknown): string {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" && /^[A-Za-z0-9_]{1,12}$/.test(code) ? code : "failed";
}

/**
 * O que a área única da página inicial lê aqui: as publicadas não lidas e se a janela de casa está aberta. Os outros
 * avisos (a Nacional e a troca de equipe) a página já lê; ela monta a área com `buildNewsFeed`. Falha numa das leituras
 * não derruba a página: só aquela parte deixa de aparecer (só o motivo curto vai ao registro).
 */
export async function readNewsParts(client: HouseClient): Promise<{ items: NewsItem[]; windowOpen: boolean }> {
  const [items, windowOpen] = await Promise.all([
    readNews(client).catch((error: unknown) => {
      log.warn("news_feed_failed", { reason: error instanceof Error ? error.message.slice(0, 40) : "unknown" });
      return [] as NewsItem[];
    }),
    readTransferWindow(client).catch(() => false),
  ]);
  return { items, windowOpen };
}

export async function readNews(client: HouseClient): Promise<NewsItem[]> {
  const { data, error } = await client.rpc("unread_news", {});
  if (error) throw withDbDigest(new Error(`news_read_failed:${errorCode(error)}`), error);
  const parsed = rows.safeParse(data ?? []);
  if (!parsed.success) throw new Error("news_read_failed:shape");
  return parsed.data
    .slice(0, newsLimit)
    .map((row) => ({ id: row.id, title: row.title, body: row.body, link: row.link, publishedAt: row.published_at }));
}

/** Marca a novidade como lida pela própria pessoa (`mark_news_read`). O banco recusa a que ela não vê, a vencida e a arquivada. */
export async function markNewsRead(client: HouseClient, id: unknown): Promise<{ ok: boolean }> {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return { ok: false };
  const { error } = await client.rpc("mark_news_read", { p_id: parsed.data });
  if (error) {
    log.warn("news_mark_read_failed", { reason: errorCode(error) });
    return { ok: false };
  }
  return { ok: true };
}
