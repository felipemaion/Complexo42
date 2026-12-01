import { describe, expect, it } from "vitest";
import { decideAcademy, listAcademyPending, readOwnAcademy, saveOwnAcademy, type AcademyClient } from "./academy";

const ME = "99999999-9999-4999-8999-999999999999";
const P1 = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-01T15:00:00Z");

// Cifra de mentira, reversível, que mostra o contexto (o AAD) em cada valor.
const deps = {
  now: NOW,
  encrypt: async (plain: string, c: { table: string; column: string; rowId: string }) => `enc[${c.table}.${c.column}.${c.rowId}](${plain})`,
  decrypt: async (value: string, c: { table: string; column: string; rowId: string }) => {
    const prefix = `enc[${c.table}.${c.column}.${c.rowId}](`;
    if (!value.startsWith(prefix)) throw new Error("aad_mismatch");
    return value.slice(prefix.length, -1);
  },
};
const sealed = (years: string, id = ME) => `enc[profile_background.academy_years_enc.${id}](${years})`;

type Reply = { data?: unknown; error?: unknown };
function fake(read: Reply = {}, rpc: Reply = {}) {
  const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
  const reads: { table: string; columns: string; filters: unknown[][] }[] = [];
  const client: AcademyClient = {
    rpc: async (fn, args) => (rpcCalls.push({ fn, args }), { data: rpc.data ?? null, error: rpc.error ?? null }),
    from: (table) => ({
      select: (columns) => {
        const filters: unknown[][] = [];
        reads.push({ table, columns, filters });
        const query = {
          eq: (...a: [string, string]) => (filters.push(["eq", ...a]), query),
          maybeSingle: async () => ({ data: read.data ?? null, error: read.error ?? null }),
        };
        return query;
      },
    }),
  };
  return { client, rpcCalls, reads };
}

describe("readOwnAcademy", () => {
  it("lê a própria linha, decifra os anos com o contexto da linha e devolve o estado", async () => {
    const f = fake({ data: { academy_years_enc: sealed("[2021,2023]"), academy_state: "approved" } });
    expect(await readOwnAcademy(f.client, ME, deps)).toEqual({ years: [2021, 2023], state: "approved" });
    expect(f.reads[0]).toMatchObject({ table: "profile_background", filters: [["eq", "profile_id", ME]] });
  });
  it("sem linha ou sem declaração: nada", async () => {
    expect(await readOwnAcademy(fake().client, ME, deps)).toEqual({ years: [], state: null });
    expect(await readOwnAcademy(fake({ data: { academy_years_enc: null, academy_state: null } }).client, ME, deps)).toEqual({ years: [], state: null });
  });
  it("falha fechado: erro, valor ilegível ou estado desconhecido viram nada", async () => {
    expect(await readOwnAcademy(fake({ error: { code: "XX" } }).client, ME, deps)).toEqual({ years: [], state: null });
    expect(await readOwnAcademy(fake({ data: { academy_years_enc: "lixo", academy_state: "pending" } }).client, ME, deps)).toEqual({ years: [], state: null });
    expect(await readOwnAcademy(fake({ data: { academy_years_enc: sealed("[2021]"), academy_state: "voando" } }).client, ME, deps)).toEqual({ years: [], state: null });
  });
});

describe("saveOwnAcademy", () => {
  it("anos novos: cifra com o contexto da linha e chama set_my_academy", async () => {
    const f = fake();
    expect(await saveOwnAcademy(f.client, ME, [2021, 2022], deps)).toEqual({ ok: true, changed: true });
    expect(f.rpcCalls).toEqual([{ fn: "set_my_academy", args: { p_years_enc: sealed("[2021,2022]") } }]);
  });
  it("os mesmos anos já gravados: não chama o banco (não volta a pendente à toa)", async () => {
    const f = fake({ data: { academy_years_enc: sealed("[2021,2022]"), academy_state: "approved" } });
    expect(await saveOwnAcademy(f.client, ME, [2021, 2022], deps)).toEqual({ ok: true, changed: false });
    expect(f.rpcCalls).toEqual([]);
  });
  it("anos diferentes do que está gravado: chama", async () => {
    const f = fake({ data: { academy_years_enc: sealed("[2021]"), academy_state: "approved" } });
    expect(await saveOwnAcademy(f.client, ME, [2021, 2022], deps)).toEqual({ ok: true, changed: true });
    expect(f.rpcCalls).toHaveLength(1);
  });
  it('"não" (nulo) limpa quando havia algo; quando não havia nada, não faz nada', async () => {
    const had = fake({ data: { academy_years_enc: sealed("[2021]"), academy_state: "pending" } });
    expect(await saveOwnAcademy(had.client, ME, null, deps)).toEqual({ ok: true, changed: true });
    expect(had.rpcCalls).toEqual([{ fn: "set_my_academy", args: { p_years_enc: null } }]);
    const none = fake();
    expect(await saveOwnAcademy(none.client, ME, null, deps)).toEqual({ ok: true, changed: false });
    expect(none.rpcCalls).toEqual([]);
  });
  it("entrada fora da regra nem chega ao banco", async () => {
    const f = fake();
    expect(await saveOwnAcademy(f.client, ME, [2019], deps)).toEqual({ ok: false, error: "invalid" });
    expect(await saveOwnAcademy(f.client, ME, [2021, 2021], deps)).toEqual({ ok: false, error: "invalid" });
    expect(await saveOwnAcademy(f.client, ME, [2026], deps)).toEqual({ ok: false, error: "invalid" });
    expect(f.rpcCalls).toEqual([]);
  });
  it.each([
    ["42501", "forbidden"],
    ["22023", "invalid"],
    ["XX000", "failed"],
  ])("erro %s do banco vira %s, sem a mensagem", async (code, error) => {
    const f = fake({}, { error: { code, message: "segredo do banco" } });
    expect(await saveOwnAcademy(f.client, ME, [2021], deps)).toEqual({ ok: false, error });
  });
});

describe("listAcademyPending (a fila da coordenação nacional)", () => {
  const row = (id: string, years: string, name: string) => ({
    profile_id: id,
    display_name_enc: `enc[profiles.display_name_enc.${id}](${name})`,
    years_enc: sealed(years, id),
    declared_at: "2026-11-30T10:00:00Z",
  });
  it("chama list_academy_pending e decifra nome e anos com o contexto de cada linha", async () => {
    const f = fake({}, { data: [row(P1, "[2022,2020]", "Ana Souza")] });
    expect(await listAcademyPending(f.client, deps)).toEqual({
      ok: true,
      items: [{ profileId: P1, name: "Ana Souza", years: [2020, 2022], declaredAt: "2026-11-30T10:00:00Z" }],
    });
    expect(f.rpcCalls).toEqual([{ fn: "list_academy_pending", args: {} }]);
  });
  it("uma linha ilegível não derruba a fila: aparece sem nome e sem anos", async () => {
    const f = fake({}, { data: [{ ...row(P1, "[2021]", "Ana"), display_name_enc: "lixo" }] });
    expect(await listAcademyPending(f.client, deps)).toEqual({
      ok: true,
      items: [{ profileId: P1, name: null, years: [2021], declaredAt: "2026-11-30T10:00:00Z" }],
    });
  });
  it("erro do banco ou forma inesperada: falha (não parece fila vazia)", async () => {
    expect(await listAcademyPending(fake({}, { error: { code: "42501" } }).client, deps)).toEqual({ ok: false, error: "forbidden" });
    expect(await listAcademyPending(fake({}, { data: [{ id: 1 }] }).client, deps)).toEqual({ ok: false, error: "failed" });
  });
});

describe("decideAcademy", () => {
  it("chama decide_academy com o perfil e a decisão", async () => {
    const f = fake();
    expect(await decideAcademy(f.client, { profileId: P1, approve: true })).toEqual({ ok: true });
    expect(await decideAcademy(f.client, { profileId: P1, approve: false })).toEqual({ ok: true });
    expect(f.rpcCalls).toEqual([
      { fn: "decide_academy", args: { p_profile: P1, p_approve: true } },
      { fn: "decide_academy", args: { p_profile: P1, p_approve: false } },
    ]);
  });
  it("entrada inválida não chega ao banco", async () => {
    const f = fake();
    expect(await decideAcademy(f.client, { profileId: "x", approve: true })).toEqual({ ok: false, error: "invalid" });
    expect(await decideAcademy(f.client, { profileId: P1, approve: "sim" })).toEqual({ ok: false, error: "invalid" });
    expect(f.rpcCalls).toEqual([]);
  });
  it.each([
    ["42501", "forbidden"],
    ["22023", "invalid"],
    ["P0002", "not_pending"],
    ["XX000", "failed"],
  ])("erro %s vira %s", async (code, error) => {
    expect(await decideAcademy(fake({}, { error: { code } }).client, { profileId: P1, approve: true })).toEqual({ ok: false, error });
  });
});
