import { afterEach, describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";
import { findPersonByEmail, maxCarriedIds, morePeopleByName, searchPeopleByName } from "./people-lookup";

const SKILL = "8f1c2a4e-0b5d-4c3a-9e7f-1a2b3c4d5e6f";
const OTHER = "9f1c2a4e-0b5d-4c3a-9e7f-1a2b3c4d5e6f";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const names: Record<string, string> = { [id(1)]: "Zélia Souza", [id(2)]: "João Silva", [id(3)]: "Joana Prado", [id(4)]: "Maria Joaquina" };

const card = (person: string) => ({ profile_id: person, display_name_enc: `enc:${person}`, state_code: "SP", municipality_code: 3550308, team_name: null, skill_ids: [SKILL] });

function fake(answers: Record<string, { data?: unknown; error?: unknown }>) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const answer = { data: [{ code: 3550308, name: "São Paulo" }], error: null };
  const query = { eq: () => query, is: () => query, not: () => query, neq: () => query, in: () => query, order: () => query, limit: () => query, maybeSingle: () => Promise.resolve(answer), then: (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok) };
  const client = {
    rpc: (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      const found = answers[fn] ?? {};
      const data = fn === "people_cards" && found.data === undefined ? (args.p_ids as string[]).map(card) : found.data;
      return Promise.resolve({ data: data ?? null, error: found.error ?? null });
    },
    from: () => ({ select: () => query }),
  } as unknown as HouseClient;
  return { client, calls };
}

const decrypt = async (value: string) => {
  const found = names[value.replace("enc:", "")];
  if (!found) throw new Error("ilegível");
  return found;
};
const candidates = [1, 2, 3, 4, 5].map((n) => [id(n), `enc:${id(n)}`]);

afterEach(() => vi.restoreAllMocks());

describe("searchPeopleByName (#420)", () => {
  it("o termo NUNCA vai ao banco: só os filtros de texto puro", async () => {
    const f = fake({ search_people_name_candidates: { data: candidates } });
    await searchPeopleByName(f.client, { term: "joao", mode: "any", skillIds: [SKILL], state: "SP", noTeam: true }, decrypt);
    expect(f.calls[0]).toEqual({ fn: "search_people_name_candidates", args: { p_skill_ids: [SKILL], p_mode: "any", p_state: "SP", p_municipality: null, p_unit: null, p_no_team: true, p_cohort: null } });
    expect(JSON.stringify(f.calls)).not.toContain("joao");
  });

  it("filtra por parte do nome sem acento, ordena por nome, e só pede os dados da página; nome ilegível fica de fora", async () => {
    const f = fake({ search_people_name_candidates: { data: candidates } });
    const result = await searchPeopleByName(f.client, { term: "joa", mode: "all", skillIds: [], limit: 2 }, decrypt);
    expect(result).toMatchObject({ ok: true, total: 3, nextPage: 2 });
    expect(result.ok && result.people.map((p) => p.name)).toEqual(["Joana Prado", "João Silva"]);
    expect(f.calls[0]?.args).toMatchObject({ p_skill_ids: null });
    expect(f.calls[1]).toEqual({ fn: "people_cards", args: { p_ids: [id(3), id(2)] } });
  });

  it("a segunda página traz o resto e não há próxima", async () => {
    const f = fake({ search_people_name_candidates: { data: candidates } });
    const result = await searchPeopleByName(f.client, { term: "joa", mode: "all", skillIds: [], limit: 2, page: 2 }, decrypt);
    expect(result).toMatchObject({ ok: true, nextPage: null });
    expect(result.ok && result.people.map((p) => p.name)).toEqual(["Maria Joaquina"]);
  });

  it("conta as habilidades em comum com as escolhidas", async () => {
    const f = fake({ search_people_name_candidates: { data: candidates } });
    const result = await searchPeopleByName(f.client, { term: "zelia", mode: "any", skillIds: [SKILL, OTHER] }, decrypt);
    expect(result.ok && result.people[0]).toMatchObject({ name: "Zélia Souza", municipality: "São Paulo", commonCount: 1 });
  });

  it("ninguém: não pede dados de página", async () => {
    const f = fake({ search_people_name_candidates: { data: [] } });
    expect(await searchPeopleByName(f.client, { term: "xyz", mode: "all", skillIds: [] }, decrypt)).toEqual({ ok: true, people: [], total: 0, nextPage: null, rest: [] });
    expect(f.calls).toHaveLength(1);
  });

  it("termo curto não chega ao banco; erros do banco viram código curto", async () => {
    const f = fake({});
    expect(await searchPeopleByName(f.client, { term: "a", mode: "all", skillIds: [] }, decrypt)).toEqual({ ok: false, error: "invalid" });
    expect(f.calls).toEqual([]);
    const limited = fake({ search_people_name_candidates: { error: { code: "54000", message: "x" } } });
    expect(await searchPeopleByName(limited.client, { term: "joao", mode: "all", skillIds: [] }, decrypt)).toEqual({ ok: false, error: "rate_limited" });
  });

  it("não escreve nada no console, nem quando o banco falha", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    const f = fake({ search_people_name_candidates: { error: { code: "XX000", message: "segredo joao" } } });
    expect(await searchPeopleByName(f.client, { term: "joao", mode: "all", skillIds: [] }, decrypt)).toEqual({ ok: false, error: "failed" });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe("findPersonByEmail (#420)", () => {
  it("pede o e-mail exato à função do banco e decifra o nome de quem voltou", async () => {
    const f = fake({ find_person_by_email: { data: [card(id(2))] } });
    const result = await findPersonByEmail(f.client, "joao@exemplo.org", decrypt);
    expect(f.calls).toEqual([{ fn: "find_person_by_email", args: { p_email: "joao@exemplo.org" } }]);
    expect(result).toMatchObject({ ok: true, people: [{ id: id(2), name: "João Silva" }] });
  });

  it("fora do escopo e inexistente são a mesma resposta vazia", async () => {
    const f = fake({ find_person_by_email: { data: [] } });
    expect(await findPersonByEmail(f.client, "ninguem@exemplo.org", decrypt)).toEqual({ ok: true, people: [], total: 0, nextPage: null, rest: [] });
  });

  it("e-mail mal formado não chega ao banco, e o erro não escreve no console", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const f = fake({ find_person_by_email: { error: { code: "XX000" } } });
    expect(await findPersonByEmail(f.client, "joao", decrypt)).toEqual({ ok: false, error: "invalid" });
    expect(f.calls).toEqual([]);
    expect(await findPersonByEmail(f.client, "joao@exemplo.org", decrypt)).toEqual({ ok: false, error: "failed" });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("morePeopleByName (#420): a página seguinte sem buscar de novo", () => {
  it("a primeira página devolve os ids que faltam, em ordem", async () => {
    const f = fake({ search_people_name_candidates: { data: candidates } });
    const result = await searchPeopleByName(f.client, { term: "joa", mode: "all", skillIds: [], limit: 1 }, decrypt);
    expect(result.ok && result.rest).toEqual([id(2), id(4)]);
    expect(maxCarriedIds).toBe(500);
  });

  it("só pede os cartões da página: não conta busca nem decifra o escopo de novo", async () => {
    const read = vi.fn(decrypt);
    const f = fake({});
    const result = await morePeopleByName(f.client, { ids: [id(2), id(4)], skillIds: [], limit: 1 }, read);
    expect(f.calls).toEqual([{ fn: "people_cards", args: { p_ids: [id(2)] } }]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: true, rest: [id(4)], people: [{ name: "João Silva" }] });
  });

  it("recusa lista vazia, id inválido ou lista grande demais sem chamar o banco", async () => {
    const f = fake({});
    for (const ids of [[], ["x"], Array.from({ length: 1001 }, (_, n) => id(n))]) {
      expect(await morePeopleByName(f.client, { ids, skillIds: [] }, decrypt)).toEqual({ ok: false, error: "invalid" });
    }
    expect(f.calls).toEqual([]);
  });
});
