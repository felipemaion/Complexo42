import { describe, expect, it } from "vitest";
import type { HouseClient } from "../types";
import { markNewsRead, newsLimit, readNews } from "./news";

// Leitor das novidades da página inicial (#307, ADR 0022): a função `unread_news` do banco já recorta pelo nível e pela
// casa da pessoa, tira as arquivadas, as vencidas e as que ela marcou como lidas, e devolve as 5 mais novas. Aqui só se
// valida a forma e devolve campos tipados. Nenhum HTML chega à tela: o React escapa o texto.
const ID = "00000000-0000-4000-8000-000000000001";
const ROW = { id: ID, unit_id: "u", title: "Encontro", body: "Sábado, 10h.", link: "https://exemplo.org/x", published_at: "2026-11-28T10:00:00Z", expires_at: "2026-12-12T10:00:00Z" };

function fakeClient(result: { data?: unknown; error?: unknown }) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const client: HouseClient = {
    rpc: async (fn, args) => (calls.push({ fn, args }), { data: result.data ?? null, error: result.error ?? null }),
    from: () => {
      throw new Error("o leitor só usa as funções do banco");
    },
  };
  return { client, calls };
}

describe("readNews", () => {
  it("pede ao banco as não lidas e devolve campos tipados", async () => {
    const { client, calls } = fakeClient({ data: [ROW, { ...ROW, id: "00000000-0000-4000-8000-000000000002", link: null }] });
    const out = await readNews(client);
    expect(calls).toEqual([{ fn: "unread_news", args: {} }]);
    expect(newsLimit).toBe(5);
    expect(out).toEqual([
      { id: ID, title: "Encontro", body: "Sábado, 10h.", link: "https://exemplo.org/x", publishedAt: "2026-11-28T10:00:00Z" },
      { id: "00000000-0000-4000-8000-000000000002", title: "Encontro", body: "Sábado, 10h.", link: null, publishedAt: "2026-11-28T10:00:00Z" },
    ]);
  });

  it("sem linhas: lista vazia", async () => {
    expect(await readNews(fakeClient({ data: [] }).client)).toEqual([]);
  });

  it("erro do banco ou forma inesperada: lança só o código, sem a mensagem", async () => {
    await expect(readNews(fakeClient({ error: { code: "42501", message: "detalhe interno" } }).client)).rejects.toThrow("news_read_failed:42501");
    await expect(readNews(fakeClient({ data: [{ id: "x" }] }).client)).rejects.toThrow("news_read_failed:shape");
    await expect(readNews(fakeClient({ error: { code: "42501", message: "detalhe interno" } }).client)).rejects.not.toThrow(/interno/);
  });
});

describe("markNewsRead", () => {
  it("chama mark_news_read com o id", async () => {
    const { client, calls } = fakeClient({});
    expect(await markNewsRead(client, ID)).toEqual({ ok: true });
    expect(calls).toEqual([{ fn: "mark_news_read", args: { p_id: ID } }]);
  });

  it("id que não é uuid nem chega ao banco", async () => {
    const { client, calls } = fakeClient({});
    expect(await markNewsRead(client, "x")).toEqual({ ok: false });
    expect(calls).toEqual([]);
  });

  it("recusa do banco (vencida, arquivada, fora do nível): falha", async () => {
    expect(await markNewsRead(fakeClient({ error: { code: "PT422", message: "news_unavailable" } }).client, ID)).toEqual({ ok: false });
  });
});
