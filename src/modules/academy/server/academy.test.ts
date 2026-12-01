import { describe, expect, it } from "vitest";
import { serializeEntries, type AcademyEntry } from "../domain/years";
import { decideAcademyYear, listAcademyPending, readOwnAcademy, saveOwnAcademy, type AcademyClient } from "./academy";

const ME = "99999999-9999-4999-8999-999999999999";
const P1 = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-01T15:00:00Z");
const AT = "2026-12-01T15:00:00.000Z";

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

const pending = (year: number): AcademyEntry => ({ year, state: "pending" });
const approved = (year: number): AcademyEntry => ({ year, state: "approved", decidedAt: "2026-11-25T10:00:00.000Z" });
const refused = (year: number): AcademyEntry => ({ year, state: "refused", decidedAt: "2026-11-26T10:00:00.000Z" });
const sealed = (entries: AcademyEntry[], id = ME) => `enc[profile_background.academy_years_enc.${id}](${serializeEntries(entries)})`;
const row = (entries: AcademyEntry[], id = ME) => ({ data: { academy_years_enc: sealed(entries, id) } });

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
  it("lê a própria linha e decifra a lista com o contexto da linha", async () => {
    const f = fake(row([approved(2021), pending(2023)]));
    expect(await readOwnAcademy(f.client, ME, deps)).toEqual({ entries: [approved(2021), pending(2023)], raw: sealed([approved(2021), pending(2023)]) });
    expect(f.reads[0]).toMatchObject({ table: "profile_background", filters: [["eq", "profile_id", ME]] });
  });
  it("sem linha ou sem declaração: nada", async () => {
    expect(await readOwnAcademy(fake().client, ME, deps)).toEqual({ entries: [], raw: null });
    expect(await readOwnAcademy(fake({ data: { academy_years_enc: null } }).client, ME, deps)).toEqual({ entries: [], raw: null });
  });
  it("falha fechado: erro ou valor ilegível viram nada declarado", async () => {
    expect(await readOwnAcademy(fake({ error: { code: "XX" } }).client, ME, deps)).toEqual({ entries: [], raw: null });
    expect(await readOwnAcademy(fake({ data: { academy_years_enc: "lixo" } }).client, ME, deps)).toEqual({ entries: [], raw: null });
  });
});

describe("saveOwnAcademy (cada ano tem a sua situação)", () => {
  it("anos novos entram pendentes, com o resumo e sem valor anterior", async () => {
    const f = fake();
    expect(await saveOwnAcademy(f.client, ME, [2022, 2021], deps)).toEqual({ ok: true, changed: true });
    expect(f.rpcCalls).toEqual([
      { fn: "set_my_academy", args: { p_years_enc: sealed([pending(2021), pending(2022)]), p_has_pending: true, p_expected_enc: null } },
    ]);
  });
  it("ano já decidido que continua marcado mantém a decisão; o novo entra pendente; o valor anterior vai junto (corrida)", async () => {
    const f = fake(row([approved(2021), refused(2022)]));
    expect(await saveOwnAcademy(f.client, ME, [2021, 2022, 2023], deps)).toEqual({ ok: true, changed: true });
    expect(f.rpcCalls).toEqual([
      {
        fn: "set_my_academy",
        args: { p_years_enc: sealed([approved(2021), refused(2022), pending(2023)]), p_has_pending: true, p_expected_enc: sealed([approved(2021), refused(2022)]) },
      },
    ]);
  });
  it("ano retirado sai; se só sobram anos decididos, não há pendente", async () => {
    const f = fake(row([approved(2021), pending(2022)]));
    await saveOwnAcademy(f.client, ME, [2021], deps);
    expect(f.rpcCalls[0]?.args).toMatchObject({ p_years_enc: sealed([approved(2021)]), p_has_pending: false });
  });
  it("os mesmos anos já gravados: não chama o banco (não mexe em nenhuma decisão)", async () => {
    const f = fake(row([approved(2021), pending(2022)]));
    expect(await saveOwnAcademy(f.client, ME, [2022, 2021], deps)).toEqual({ ok: true, changed: false });
    expect(f.rpcCalls).toEqual([]);
  });
  it('"não" (nulo) limpa quando havia algo; quando não havia nada, não faz nada', async () => {
    const had = fake(row([pending(2021)]));
    expect(await saveOwnAcademy(had.client, ME, null, deps)).toEqual({ ok: true, changed: true });
    expect(had.rpcCalls).toEqual([{ fn: "set_my_academy", args: { p_years_enc: null, p_has_pending: null, p_expected_enc: sealed([pending(2021)]) } }]);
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
    ["P0002", "changed"],
    ["XX000", "failed"],
  ])("erro %s do banco vira %s, sem a mensagem", async (code, error) => {
    const f = fake({}, { error: { code, message: "segredo do banco" } });
    expect(await saveOwnAcademy(f.client, ME, [2021], deps)).toEqual({ ok: false, error });
  });
});

describe("listAcademyPending (a fila da coordenação nacional)", () => {
  const queueRow = (id: string, entries: AcademyEntry[], name: string) => ({
    profile_id: id,
    display_name_enc: `enc[profiles.display_name_enc.${id}](${name})`,
    years_enc: sealed(entries, id),
    declared_at: "2026-11-30T10:00:00Z",
  });
  it("chama list_academy_pending e decifra nome e lista com o contexto de cada linha", async () => {
    const f = fake({}, { data: [queueRow(P1, [pending(2022), approved(2020)], "Ana Souza")] });
    expect(await listAcademyPending(f.client, deps)).toEqual({
      ok: true,
      items: [{ profileId: P1, name: "Ana Souza", entries: [approved(2020), pending(2022)], declaredAt: "2026-11-30T10:00:00Z" }],
    });
    expect(f.rpcCalls).toEqual([{ fn: "list_academy_pending", args: {} }]);
  });
  it("só entra na fila quem tem ano pendente de verdade (o resumo é do dono, a lista é a que vale)", async () => {
    const f = fake({}, { data: [queueRow(P1, [approved(2021)], "Ana")] });
    expect(await listAcademyPending(f.client, deps)).toEqual({ ok: true, items: [] });
  });
  it("uma linha ilegível não derruba a fila: o nome some, e a lista ilegível não entra", async () => {
    const f = fake({}, { data: [{ ...queueRow(P1, [pending(2021)], "Ana"), display_name_enc: "lixo" }, { ...queueRow("22222222-2222-4222-8222-222222222222", [pending(2021)], "B"), years_enc: "lixo" }] });
    expect(await listAcademyPending(f.client, deps)).toEqual({
      ok: true,
      items: [{ profileId: P1, name: null, entries: [pending(2021)], declaredAt: "2026-11-30T10:00:00Z" }],
    });
  });
  it("erro do banco ou forma inesperada: falha (não parece fila vazia)", async () => {
    expect(await listAcademyPending(fake({}, { error: { code: "42501" } }).client, deps)).toEqual({ ok: false, error: "forbidden" });
    expect(await listAcademyPending(fake({}, { data: [{ id: 1 }] }).client, deps)).toEqual({ ok: false, error: "failed" });
  });
});

describe("decideAcademyYear (a decisão é por ano)", () => {
  it("aprova um ano: lê a lista, decide só esse ano e manda o valor anterior (corrida) e o resumo", async () => {
    const f = fake(row([pending(2021), pending(2022)], P1));
    expect(await decideAcademyYear(f.client, { profileId: P1, year: 2021, approve: true }, deps)).toEqual({ ok: true });
    expect(f.reads[0]).toMatchObject({ table: "profile_background", filters: [["eq", "profile_id", P1]] });
    expect(f.rpcCalls).toEqual([
      {
        fn: "decide_academy",
        args: {
          p_profile: P1,
          p_expected_enc: sealed([pending(2021), pending(2022)], P1),
          p_new_enc: sealed([{ year: 2021, state: "approved", decidedAt: AT }, pending(2022)], P1),
          p_has_pending: true,
          p_approve: true,
        },
      },
    ]);
  });
  it("recusa o último ano pendente: o resumo vira falso", async () => {
    const f = fake(row([approved(2021), pending(2022)], P1));
    await decideAcademyYear(f.client, { profileId: P1, year: 2022, approve: false }, deps);
    expect(f.rpcCalls[0]?.args).toMatchObject({ p_new_enc: sealed([approved(2021), { year: 2022, state: "refused", decidedAt: AT }], P1), p_has_pending: false, p_approve: false });
  });
  it("ano já decidido, fora da lista ou sem declaração: not_pending, sem chamar o banco", async () => {
    const decided = fake(row([approved(2021)], P1));
    expect(await decideAcademyYear(decided.client, { profileId: P1, year: 2021, approve: true }, deps)).toEqual({ ok: false, error: "not_pending" });
    const other = fake(row([pending(2021)], P1));
    expect(await decideAcademyYear(other.client, { profileId: P1, year: 2023, approve: true }, deps)).toEqual({ ok: false, error: "not_pending" });
    const none = fake();
    expect(await decideAcademyYear(none.client, { profileId: P1, year: 2021, approve: true }, deps)).toEqual({ ok: false, error: "not_pending" });
    expect([...decided.rpcCalls, ...other.rpcCalls, ...none.rpcCalls]).toEqual([]);
  });
  it("entrada inválida nem lê nem chama o banco", async () => {
    const f = fake(row([pending(2021)], P1));
    for (const input of [{ profileId: "x", year: 2021, approve: true }, { profileId: P1, year: "2021", approve: true }, { profileId: P1, year: 2021.5, approve: true }, { profileId: P1, year: 2021, approve: "sim" }]) {
      expect(await decideAcademyYear(f.client, input, deps)).toEqual({ ok: false, error: "invalid" });
    }
    expect(f.reads).toEqual([]);
    expect(f.rpcCalls).toEqual([]);
  });
  it.each([
    ["42501", "forbidden"],
    ["22023", "invalid"],
    ["P0002", "not_pending"],
    ["XX000", "failed"],
  ])("erro %s do banco vira %s", async (code, error) => {
    const f = fake(row([pending(2021)], P1), { error: { code } });
    expect(await decideAcademyYear(f.client, { profileId: P1, year: 2021, approve: true }, deps)).toEqual({ ok: false, error });
  });
  it("erro ao ler a lista: falha, sem chamar o banco", async () => {
    const f = fake({ error: { code: "XX" } });
    expect(await decideAcademyYear(f.client, { profileId: P1, year: 2021, approve: true }, deps)).toEqual({ ok: false, error: "failed" });
    expect(f.rpcCalls).toEqual([]);
  });
});
