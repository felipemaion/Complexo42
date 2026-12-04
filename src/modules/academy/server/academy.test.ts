import { describe, expect, it } from "vitest";
import { academyYears } from "../domain/years";
import { academyCohortMembers, indexBatch, decideAcademyYear, listAcademyPending, readOwnAcademy, saveOwnAcademy, type AcademyClient } from "./academy";

const ME = "99999999-9999-4999-8999-999999999999";
const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";

// Índice cego de mentira (estável por pessoa e ano) e cifra de mentira, reversível, que mostra o contexto (o AAD) em cada valor.
const hm = (profileId: string, year: number) => `h(${profileId}:${year})`;
const ctx = (profileId: string) => `profile_academy_years.year_enc.${profileId}`;
const sealed = (profileId: string, year: number) => `enc[${ctx(profileId)}](${year})`;
const deps = {
  yearBlindIndex: async (profileId: string, year: number) => hm(profileId, year),
  encrypt: async (plain: string, c: { table: string; column: string; rowId: string }) => `enc[${c.table}.${c.column}.${c.rowId}](${plain})`,
  decrypt: async (value: string, c: { table: string; column: string; rowId: string }) => {
    const prefix = `enc[${c.table}.${c.column}.${c.rowId}](`;
    if (!value.startsWith(prefix)) throw new Error("aad_mismatch");
    return value.slice(prefix.length, -1);
  },
};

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
        return {
          eq: (...a: [string, string]) => {
            filters.push(["eq", ...a]);
            return Promise.resolve({ data: read.data ?? null, error: read.error ?? null });
          },
        };
      },
    }),
  };
  return { client, rpcCalls, reads };
}
const row = (profileId: string, year: number, state = "pending", decidedAt: string | null = null) => ({
  year_hmac: hm(profileId, year),
  year_enc: sealed(profileId, year),
  state,
  decided_at: decidedAt,
});

describe("readOwnAcademy (a situação de cada ano vem do banco, não de um valor que a pessoa escreve)", () => {
  it("lê as linhas da pessoa e decifra cada ano com o contexto da própria linha", async () => {
    const f = fake({ data: [row(ME, 2023, "refused", "2026-11-26T10:00:00Z"), row(ME, 2021, "approved", "2026-11-25T10:00:00Z"), row(ME, 2024)] });
    expect(await readOwnAcademy(f.client, ME, deps)).toEqual({
      entries: [
        { year: 2021, state: "approved", decidedAt: "2026-11-25T10:00:00Z" },
        { year: 2023, state: "refused", decidedAt: "2026-11-26T10:00:00Z" },
        { year: 2024, state: "pending" },
      ],
      hmacs: [hm(ME, 2023), hm(ME, 2021), hm(ME, 2024)],
      unreadable: 0,
    });
    expect(f.reads[0]).toMatchObject({ table: "profile_academy_years", filters: [["eq", "profile_id", ME]] });
  });
  it("sem linhas: nada declarado", async () => {
    expect(await readOwnAcademy(fake({ data: [] }).client, ME, deps)).toEqual({ entries: [], hmacs: [], unreadable: 0 });
  });
  it("linha que não decifra (chave trocada) é contada, não escondida", async () => {
    const f = fake({ data: [row(ME, 2021, "approved", "2026-11-25T10:00:00Z"), { ...row(ME, 2022), year_enc: "lixo" }] });
    expect(await readOwnAcademy(f.client, ME, deps)).toMatchObject({ entries: [{ year: 2021, state: "approved" }], unreadable: 1, hmacs: [hm(ME, 2021), hm(ME, 2022)] });
  });
  it("erro de leitura: falha visível (não parece 'nada declarado')", async () => {
    expect(await readOwnAcademy(fake({ error: { code: "XX" } }).client, ME, deps)).toEqual({ error: "failed" });
    expect(await readOwnAcademy(fake({ data: [{ nope: 1 }] }).client, ME, deps)).toEqual({ error: "failed" });
  });
});

describe("saveOwnAcademy (a pessoa só diz QUAIS anos; nunca a situação)", () => {
  it("manda só o índice e o ano cifrado de cada ano, sem situação nenhuma", async () => {
    const f = fake({ data: [] });
    expect(await saveOwnAcademy(f.client, ME, [2022, 2021], deps)).toEqual({ ok: true, changed: true });
    expect(f.rpcCalls).toEqual([
      { fn: "set_my_academy", args: { p_years: [{ hmac: hm(ME, 2021), enc: sealed(ME, 2021) }, { hmac: hm(ME, 2022), enc: sealed(ME, 2022) }] } },
    ]);
    expect(JSON.stringify(f.rpcCalls)).not.toMatch(/approved|refused|pending/);
  });
  it("os mesmos anos já gravados: não chama o banco", async () => {
    const f = fake({ data: [row(ME, 2021, "approved", "2026-11-25T10:00:00Z"), row(ME, 2022)] });
    expect(await saveOwnAcademy(f.client, ME, [2022, 2021], deps)).toEqual({ ok: true, changed: false });
    expect(f.rpcCalls).toEqual([]);
  });
  it("ano a mais ou a menos: chama (o banco mantém as decisões dos anos que continuam)", async () => {
    const f = fake({ data: [row(ME, 2021, "approved", "2026-11-25T10:00:00Z")] });
    expect(await saveOwnAcademy(f.client, ME, [2021, 2023], deps)).toEqual({ ok: true, changed: true });
    expect(f.rpcCalls[0]?.args).toMatchObject({ p_years: [{ hmac: hm(ME, 2021) }, { hmac: hm(ME, 2023) }] });
  });
  it('"não" apaga sempre que há linhas, mesmo ilegíveis; sem linhas, não faz nada', async () => {
    const had = fake({ data: [{ ...row(ME, 2021), year_enc: "lixo" }] });
    expect(await saveOwnAcademy(had.client, ME, null, deps)).toEqual({ ok: true, changed: true });
    expect(had.rpcCalls).toEqual([{ fn: "set_my_academy", args: { p_years: null } }]);
    const none = fake({ data: [] });
    expect(await saveOwnAcademy(none.client, ME, null, deps)).toEqual({ ok: true, changed: false });
    expect(none.rpcCalls).toEqual([]);
  });
  it("lista ilegível pode ser substituída: o índice novo troca as linhas antigas", async () => {
    const f = fake({ data: [{ ...row(ME, 2021), year_hmac: "indice-da-chave-antiga", year_enc: "lixo" }] });
    expect(await saveOwnAcademy(f.client, ME, [2021], deps)).toEqual({ ok: true, changed: true });
    expect(f.rpcCalls[0]?.args).toEqual({ p_years: [{ hmac: hm(ME, 2021), enc: sealed(ME, 2021) }] });
  });
  it("não consegue ler o que há gravado: falha visível, sem gravar", async () => {
    const f = fake({ error: { code: "XX" } });
    expect(await saveOwnAcademy(f.client, ME, [2021], deps)).toEqual({ ok: false, error: "failed" });
    expect(await saveOwnAcademy(f.client, ME, null, deps)).toEqual({ ok: false, error: "failed" });
    expect(f.rpcCalls).toEqual([]);
  });
  it("entrada fora da regra nem chega ao banco", async () => {
    const f = fake({ data: [] });
    expect(await saveOwnAcademy(f.client, ME, [2019], deps)).toEqual({ ok: false, error: "invalid" });
    expect(await saveOwnAcademy(f.client, ME, [2021, 2021], deps)).toEqual({ ok: false, error: "invalid" });
    expect(await saveOwnAcademy(f.client, ME, [2028], deps)).toEqual({ ok: false, error: "invalid" });
    expect(f.rpcCalls).toEqual([]);
  });
  it.each([
    ["42501", "forbidden"],
    ["22023", "invalid"],
    ["XX000", "failed"],
  ])("erro %s do banco vira %s, sem a mensagem", async (code, error) => {
    const f = fake({ data: [] }, { error: { code, message: "segredo do banco" } });
    expect(await saveOwnAcademy(f.client, ME, [2021], deps)).toEqual({ ok: false, error });
  });
});

describe("listAcademyPending (a fila da coordenação nacional)", () => {
  const queueRow = (id: string, year: number, name: string, declaredAt = "2026-11-30T10:00:00Z") => ({
    profile_id: id,
    display_name_enc: `enc[profiles.display_name_enc.${id}](${name})`,
    year_ref: hm(id, year),
    year_enc: sealed(id, year),
    declared_at: declaredAt,
  });
  it("chama list_academy_pending, decifra e agrupa por pessoa, com os anos em ordem", async () => {
    const f = fake({}, { data: [queueRow(P1, 2023, "Ana Souza"), queueRow(P2, 2021, "Beto", "2026-11-29T10:00:00Z"), queueRow(P1, 2021, "Ana Souza", "2026-11-28T10:00:00Z")] });
    expect(await listAcademyPending(f.client, deps)).toEqual({
      ok: true,
      items: [
        { profileId: P1, name: "Ana Souza", entries: [{ year: 2021, state: "pending" }, { year: 2023, state: "pending" }], declaredAt: "2026-11-28T10:00:00Z" },
        { profileId: P2, name: "Beto", entries: [{ year: 2021, state: "pending" }], declaredAt: "2026-11-29T10:00:00Z" },
      ],
    });
    expect(f.rpcCalls).toEqual([{ fn: "list_academy_pending", args: {} }]);
  });
  it("nome ilegível: aparece sem nome; ano ilegível: a linha some (não há o que mostrar)", async () => {
    const f = fake({}, { data: [{ ...queueRow(P1, 2021, "Ana"), display_name_enc: "lixo" }, { ...queueRow(P2, 2022, "B"), year_enc: "lixo" }] });
    expect(await listAcademyPending(f.client, deps)).toEqual({
      ok: true,
      items: [{ profileId: P1, name: null, entries: [{ year: 2021, state: "pending" }], declaredAt: "2026-11-30T10:00:00Z" }],
    });
  });
  it("erro do banco ou forma inesperada: falha (não parece fila vazia)", async () => {
    expect(await listAcademyPending(fake({}, { error: { code: "42501" } }).client, deps)).toEqual({ ok: false, error: "forbidden" });
    expect(await listAcademyPending(fake({}, { data: [{ id: 1 }] }).client, deps)).toEqual({ ok: false, error: "failed" });
  });
});

describe("decideAcademyYear (a decisão é por ano, e o banco protege a corrida)", () => {
  it("chama decide_academy com o perfil, o índice do ano e a decisão", async () => {
    const f = fake();
    expect(await decideAcademyYear(f.client, { profileId: P1, year: 2021, approve: true }, deps)).toEqual({ ok: true });
    expect(await decideAcademyYear(f.client, { profileId: P1, year: 2023, approve: false }, deps)).toEqual({ ok: true });
    expect(f.rpcCalls).toEqual([
      { fn: "decide_academy", args: { p_profile: P1, p_year_hmac: hm(P1, 2021), p_approve: true } },
      { fn: "decide_academy", args: { p_profile: P1, p_year_hmac: hm(P1, 2023), p_approve: false } },
    ]);
  });
  it("entrada inválida nem chega ao banco", async () => {
    const f = fake();
    for (const input of [{ profileId: "x", year: 2021, approve: true }, { profileId: P1, year: "2021", approve: true }, { profileId: P1, year: 2021.5, approve: true }, { profileId: P1, year: 2021, approve: "sim" }]) {
      expect(await decideAcademyYear(f.client, input, deps)).toEqual({ ok: false, error: "invalid" });
    }
    expect(f.rpcCalls).toEqual([]);
  });
  it.each([
    ["42501", "forbidden"],
    ["22023", "invalid"],
    ["P0002", "not_pending"],
    ["XX000", "failed"],
  ])("erro %s do banco vira %s", async (code, error) => {
    expect(await decideAcademyYear(fake({}, { error: { code } }).client, { profileId: P1, year: 2021, approve: true }, deps)).toEqual({ ok: false, error });
  });
});

describe("academyCohortMembers (#519: o filtro por coorte, sem decifrar nada)", () => {
  const approved = [[P1, hm(P1, 2021)], [P1, hm(P1, 2023)], [P2, hm(P2, 2024)]];
  const noDecrypt = { yearIndexer: async () => hm };

  it("uma coorte, várias (basta uma) e todas", async () => {
    const ids = async (wanted: number[] | "all") => {
      const result = await academyCohortMembers(fake({}, { data: approved }).client, "skills", wanted, noDecrypt);
      return result.ok ? result.ids.sort() : result.error;
    };
    expect(await ids([2021])).toEqual([P1]);
    expect(await ids([2023, 2024])).toEqual([P1, P2]);
    expect(await ids([2021, 2023])).toEqual([P1]);
    expect(await ids([2027])).toEqual([]);
    expect(await ids("all")).toEqual([P1, P2]);
  });
  it("o índice de outra pessoa não casa", async () => {
    const result = await academyCohortMembers(fake({}, { data: [[P2, hm(P1, 2021)]] }).client, "skills", [2021], noDecrypt);
    expect(result).toEqual({ ok: true, ids: [] });
  });
  it("erro do banco sobe só como código; resposta torta é falha", async () => {
    expect(await academyCohortMembers(fake({}, { error: { code: "42501" } }).client, "skills", "all", noDecrypt)).toEqual({ ok: false, error: "forbidden" });
    expect(await academyCohortMembers(fake({}, { data: [["x"]] }).client, "skills", "all", noDecrypt)).toEqual({ ok: false, error: "failed" });
  });

  it("um ano aprovado que não está entre os pedidos não entra, mesmo pedindo quase todos", async () => {
    const result = await academyCohortMembers(fake({}, { data: [[P1, hm(P1, 2019)]] }).client, "skills", [2020, 2021, 2022, 2023, 2024, 2025, 2026], noDecrypt);
    expect(result).toEqual({ ok: true, ids: [] });
  });
  it("devolve o laço de eventos a cada lote de índices, sem perder ninguém", async () => {
    const people = Array.from({ length: indexBatch + 1 }, (_, n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
    let pauses = 0;
    const result = await academyCohortMembers(fake({}, { data: people.map((id) => [id, hm(id, 2022)]) }).client, "skills", [2021, 2022], {
      yearIndexer: async () => hm,
      pause: async () => void (pauses += 1),
    });
    expect(result.ok && result.ids.length).toBe(people.length);
    expect(pauses).toBe(2);
  });
  it("limite estourado: erro próprio, sem calcular índice nenhum", async () => {
    let asked = 0;
    const result = await academyCohortMembers(fake({}, { error: { code: "54000" } }).client, "name", [2021], {
      yearIndexer: async () => {
        asked += 1;
        return hm;
      },
    });
    expect(result).toEqual({ ok: false, error: "rate_limited" });
    expect(asked).toBe(0);
  });
  it("ano fora da lista é descartado antes de tudo; sem nenhum que valha é inválido, sem tocar no banco (0000, 9999, 40 anos)", async () => {
    const known = academyYears();
    let asked = 0;
    const untouched = { rpc: async () => ((asked += 1), { data: [], error: null }) };
    expect(await academyCohortMembers(untouched, "skills", [0, 9999], noDecrypt)).toEqual({ ok: false, error: "invalid" });
    expect(asked).toBe(0);
    let computed = 0;
    const forty = Array.from({ length: 40 }, (_, n) => (known[0] as number) - 20 + n);
    const result = await academyCohortMembers(fake({}, { data: [[P1, hm(P1, 1999)]] }).client, "skills", [0, 9999, ...forty], {
      yearIndexer: async () => (id, year) => {
        computed += 1;
        return hm(id, year);
      },
    });
    expect(result).toEqual({ ok: true, ids: [] });
    expect(computed).toBe(forty.filter((year) => known.includes(year)).length);
    expect(computed).toBeLessThanOrEqual(known.length);
  });
});
