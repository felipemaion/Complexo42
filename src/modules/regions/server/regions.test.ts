// Leitura da tela de regiões (#528): os estados que a pessoa redesenha, a escolha do estado pela URL e a região, que só
// vale se for daquele estado. Erro do banco é falha visível, nunca lista vazia.
import { describe, expect, it } from "vitest";
import { readRegionsScreen, type RegionsClient } from "./regions";

const ME = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";
const SP = { id: "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a", name: "São Paulo", path: "br.sp" };
const RJ = { id: "6a1d9b2f-3c4e-4d6f-9a0b-1c2d3e4f5a6b", name: "Rio de Janeiro", path: "br.rj" };
const ZONA = { id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", name: "Zona Leste" };

type Answers = { roles: unknown; states: unknown; regions: Record<string, unknown> };

/** Cliente falso: cada consulta responde pelo que pede (papéis, estados ou regiões de um estado). */
function fakeClient(answers: Answers, error: unknown = null) {
  const parents: unknown[] = [];
  const client = {
    from: (table: string) => {
      let columns = "";
      let parent: unknown;
      const chain = {
        select: (cols: string) => ((columns = cols), chain),
        eq: (column: string, value: unknown) => (column === "parent_id" && ((parent = value), parents.push(value)), chain),
        is: () => chain,
        not: () => chain,
        order: () => chain,
        then: (resolve: (value: unknown) => unknown) => {
          if (error) return resolve({ data: null, error });
          if (table === "role_assignments") return resolve({ data: answers.roles, error: null });
          if (columns === "id,name,path") return resolve({ data: answers.states, error: null });
          return resolve({ data: answers.regions[String(parent)] ?? [], error: null });
        },
      };
      return chain;
    },
  };
  return { client: client as unknown as RegionsClient, parents };
}

const national = { roles: [{ unit: { path: "br" } }], states: [RJ, SP], regions: { [SP.id]: [ZONA] } };

describe("readRegionsScreen", () => {
  it("o estado vem da URL e a região só se for dele", async () => {
    const { client, parents } = fakeClient(national);
    const screen = await readRegionsScreen(client, ME, { stateId: SP.id, regionId: ZONA.id });
    expect(screen).toEqual({ states: [RJ, SP], state: SP, regions: [ZONA], region: ZONA });
    expect(parents).toEqual([SP.id]);
  });

  it("região de outro estado não abre", async () => {
    const { client } = fakeClient(national);
    const screen = await readRegionsScreen(client, ME, { stateId: RJ.id, regionId: ZONA.id });
    expect(screen.state).toEqual(RJ);
    expect(screen.region).toBeNull();
  });

  it("estado fora do escopo na URL: nenhum escolhido (com mais de um)", async () => {
    const { client, parents } = fakeClient(national);
    const screen = await readRegionsScreen(client, ME, { stateId: "00000000-0000-4000-8000-000000000000" });
    expect(screen).toEqual({ states: [RJ, SP], state: null, regions: [], region: null });
    expect(parents).toEqual([]);
  });

  it("com um estado só, ele é o escolhido sem parâmetro", async () => {
    const { client } = fakeClient({ roles: [{ unit: { path: "br.sp" } }], states: [RJ, SP], regions: { [SP.id]: [ZONA] } });
    const screen = await readRegionsScreen(client, ME, {});
    expect(screen.states).toEqual([SP]);
    expect(screen.state).toEqual(SP);
    expect(screen.regions).toEqual([ZONA]);
  });

  it("gestor só de região: nenhum estado", async () => {
    const { client } = fakeClient({ roles: [{ unit: { path: "br.sp.zl" } }], states: [RJ, SP], regions: {} });
    expect((await readRegionsScreen(client, ME, {})).states).toEqual([]);
  });

  it("erro do banco é falha visível", async () => {
    const { client } = fakeClient(national, { code: "XX000" });
    await expect(readRegionsScreen(client, ME, {})).rejects.toThrow("regions_read_failed");
  });
});
