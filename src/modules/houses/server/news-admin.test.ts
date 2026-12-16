import { describe, expect, it } from "vitest";
import type { HouseClient, HouseQuery } from "../types";
import { archiveNews, publishNews, readHouseLeaderTargets, readManagedNews, readNewsUnits } from "./news-admin";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";
const ME = "99999999-9999-4999-8999-999999999999";
const input = { unitId: U1, title: "Encontro", body: "Sábado, 10h.", link: null, expiresAt: null, houseKey: null };

type Reply = { data?: unknown; error?: unknown };
function fake(tables: Record<string, Reply> = {}, rpc: Reply = {}) {
  const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
  const reads: { table: string; columns: string; filters: unknown[][] }[] = [];
  const client: HouseClient = {
    rpc: async (fn, args) => (rpcCalls.push({ fn, args }), { data: rpc.data ?? null, error: rpc.error ?? null }),
    from: (table) => ({
      select: (columns) => {
        const filters: unknown[][] = [];
        reads.push({ table, columns, filters });
        const reply = { data: tables[table]?.data ?? null, error: tables[table]?.error ?? null };
        const query: HouseQuery & { range(from: number, to: number): Promise<Reply> } = {
          eq: (...a) => (filters.push(["eq", ...a]), query),
          is: (...a) => (filters.push(["is", ...a]), query),
          not: (...a) => (filters.push(["not", ...a]), query),
          neq: (...a) => (filters.push(["neq", ...a]), query),
          in: (...a) => (filters.push(["in", ...a]), query),
          order: (...a) => (filters.push(["order", ...a]), query),
          limit: (...a) => (filters.push(["limit", ...a]), query),
          maybeSingle: async () => reply,
          // O PostgREST corta em 1000 sem avisar.
          range: async (from, to) => (
            filters.push(["range", from, to]),
            { ...reply, data: Array.isArray(reply.data) ? reply.data.slice(from, Math.min(to + 1, from + 1000)) : reply.data }
          ),
          // oxlint-disable-next-line unicorn/no-thenable
          then: (resolve, reject) =>
            Promise.resolve({ ...reply, data: Array.isArray(reply.data) ? reply.data.slice(0, 1000) : reply.data }).then(resolve, reject),
        };
        return query;
      },
    }),
  };
  return { client, rpcCalls, reads };
}

describe("publishNews", () => {
  it("chama publish_news com os parâmetros certos e devolve o id", async () => {
    const f = fake({}, { data: U2 });
    expect(await publishNews(f.client, { ...input, link: "https://exemplo.org/a", expiresAt: "2026-12-05T23:59:59-03:00" })).toEqual({ ok: true, id: U2 });
    expect(f.rpcCalls).toEqual([
      { fn: "publish_news", args: { p_unit: U1, p_title: "Encontro", p_body: "Sábado, 10h.", p_link: "https://exemplo.org/a", p_expires_at: "2026-12-05T23:59:59-03:00", p_house: null } },
    ]);
  });

  it("entrada inválida nem chega ao banco", async () => {
    const f = fake();
    expect(await publishNews(f.client, { ...input, unitId: "x" })).toEqual({ ok: false, error: "invalid" });
    expect(f.rpcCalls).toEqual([]);
  });

  it.each([
    ["42501", "forbidden"],
    ["22023", "invalid"],
    ["XX000", "failed"],
  ])("erro %s do banco vira %s", async (code, error) => {
    const f = fake({}, { error: { code, message: "segredo do banco" } });
    expect(await publishNews(f.client, input)).toEqual({ ok: false, error });
  });
});

describe("publishNews com casa (ADR 0022)", () => {
  it("manda a casa em p_house", async () => {
    const f = fake({}, { data: U2 });
    await publishNews(f.client, { ...input, houseKey: "casa-a" });
    expect(f.rpcCalls[0]?.args).toMatchObject({ p_unit: U1, p_house: "casa-a" });
  });
});

describe("readHouseLeaderTargets (onde o líder de casa publica)", () => {
  it("lê os próprios papéis de líder de casa vigentes e fica com as unidades ativas", async () => {
    const f = fake({
      role_assignments: {
        data: [
          { house_key: "casa-a", unit: { id: U1, name: "São Paulo", status: "active" } },
          { house_key: "casa-b", unit: { id: U2, name: "Velha", status: "archived" } },
        ],
      },
    });
    expect(await readHouseLeaderTargets(f.client, ME)).toEqual([{ unitId: U1, unitName: "São Paulo", houseKey: "casa-a" }]);
    expect(f.reads[0]?.filters).toEqual(
      expect.arrayContaining([["eq", "profile_id", ME], ["eq", "role", "house_coordinator"], ["is", "revoked_at", null]]),
    );
  });

  it("falha na leitura ou forma inesperada: lista vazia (falha fechada)", async () => {
    expect(await readHouseLeaderTargets(fake({ role_assignments: { error: { code: "42501" } } }).client, ME)).toEqual([]);
    expect(await readHouseLeaderTargets(fake({ role_assignments: { data: [{ x: 1 }] } }).client, ME)).toEqual([]);
  });
});

describe("archiveNews", () => {
  it("chama archive_news", async () => {
    const f = fake();
    expect(await archiveNews(f.client, { id: U1 })).toEqual({ ok: true });
    expect(f.rpcCalls).toEqual([{ fn: "archive_news", args: { p_id: U1 } }]);
  });
  it("id inválido não chega ao banco; 42501 vira forbidden", async () => {
    const f = fake({}, { error: { code: "42501" } });
    expect(await archiveNews(f.client, { id: "x" })).toEqual({ ok: false, error: "invalid" });
    expect(f.rpcCalls).toEqual([]);
    expect(await archiveNews(f.client, { id: U1 })).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("readNewsUnits (as unidades onde a pessoa pode publicar)", () => {
  const roles = { data: [{ unit: { id: U1, path: "br.sp" } }] };
  const units = {
    data: [
      { id: U3, name: "Brasil", path: "br" },
      { id: U1, name: "São Paulo", path: "br.sp" },
      { id: U2, name: "Campinas", path: "br.sp.campinas" },
      { id: "44444444-4444-4444-8444-444444444444", name: "Rio", path: "br.rj" },
      { id: "55555555-5555-4555-8555-555555555555", name: "Outra", path: "br.spx" },
    ],
  };

  it("fica com a unidade do papel e as de baixo, sem as de cima nem as irmãs", async () => {
    const f = fake({ role_assignments: roles, units });
    expect(await readNewsUnits(f.client, ME)).toEqual([
      { id: U1, name: "São Paulo" },
      { id: U2, name: "Campinas" },
    ]);
    expect(f.reads[0]?.filters).toEqual(expect.arrayContaining([["eq", "profile_id", ME], ["eq", "role", "manager"], ["is", "revoked_at", null]]));
  });

  it("só pede unidades ativas (o banco recusa publicar em arquivada)", async () => {
    const f = fake({ role_assignments: roles, units });
    await readNewsUnits(f.client, ME);
    expect(f.reads[1]).toMatchObject({ table: "units" });
    expect(f.reads[1]?.filters).toEqual(expect.arrayContaining([["eq", "status", "active"]]));
  });

  it("sem papel de gestor, lista vazia (e nem lê as unidades)", async () => {
    const f = fake({ role_assignments: { data: [] }, units });
    expect(await readNewsUnits(f.client, ME)).toEqual([]);
    expect(f.reads.map((r) => r.table)).toEqual(["role_assignments"]);
  });

  it("lê todas as páginas: com mais de 1000 unidades, nenhuma de baixo some (#685)", async () => {
    const many = Array.from({ length: 2500 }, (_, n) => ({ id: `t${n}`, name: `Equipe ${n}`, path: `br.sp.t${n}` }));
    const f = fake({ role_assignments: roles, units: { data: [...units.data, ...many] } });
    expect(await readNewsUnits(f.client, ME)).toHaveLength(2502);
    expect(f.reads.filter((r) => r.table === "units").length).toBeGreaterThan(2);
  });

  it("falha na leitura: lista vazia (falha fechada)", async () => {
    expect(await readNewsUnits(fake({ role_assignments: { error: { code: "XX" } } }).client, ME)).toEqual([]);
    expect(await readNewsUnits(fake({ role_assignments: roles, units: { error: { code: "XX" } } }).client, ME)).toEqual([]);
  });
});

describe("readManagedNews (a lista de gestão vem do escopo de gestor, pela função do banco)", () => {
  const row = { id: U1, unit_id: U2, unit_name: "Equipe 2", house_key: "casa-a", title: "T", published_at: "2026-11-28T10:00:00Z", expires_at: "2026-12-12T10:00:00Z" };

  it("chama list_managed_news e devolve a unidade com o nome", async () => {
    const f = fake({}, { data: [row] });
    expect(await readManagedNews(f.client, null)).toEqual({
      news: [{ id: U1, unitId: U2, unitName: "Equipe 2", houseKey: "casa-a", title: "T", publishedAt: "2026-11-28T10:00:00Z", expiresAt: "2026-12-12T10:00:00Z" }],
      more: false,
    });
    expect(f.rpcCalls).toEqual([{ fn: "list_managed_news", args: {} }]);
    expect(f.reads).toEqual([]);
  });

  it("o recorte vai para o banco, antes do limite (#685)", async () => {
    const f = fake({}, { data: [] });
    await readManagedNews(f.client, { unitId: U1, houseKey: null });
    await readManagedNews(f.client, { unitId: U1, houseKey: "casa-a" });
    expect(f.rpcCalls).toEqual([
      { fn: "list_managed_news", args: { p_unit: U1 } },
      { fn: "list_managed_news", args: { p_unit: U1, p_house: "casa-a" } },
    ]);
  });

  it("a 51ª linha só diz que há mais: mostra 50", async () => {
    const rows = Array.from({ length: 51 }, (_, n) => ({ ...row, id: `id-${n}` }));
    const { news, more } = await readManagedNews(fake({}, { data: rows }).client, null);
    expect(news).toHaveLength(50);
    expect(news.at(-1)?.id).toBe("id-49");
    expect(more).toBe(true);
  });

  it("erro ou forma inesperada: lista vazia", async () => {
    const none = { news: [], more: false };
    expect(await readManagedNews(fake({}, { error: { code: "XX" } }).client, null)).toEqual(none);
    expect(await readManagedNews(fake({}, { data: [{ id: 1 }] }).client, null)).toEqual(none);
    expect(await readManagedNews(fake({}, { data: null }).client, null)).toEqual(none);
  });
});
