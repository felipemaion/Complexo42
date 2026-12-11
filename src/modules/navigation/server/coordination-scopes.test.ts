// Leitura dos escopos da coordenação (#540): os próprios papéis ativos e as delegações, com o JWT de
// quem está logado (R14). Falha na leitura devolve `null`, e quem chama esconde a coordenação.
import { describe, expect, it } from "vitest";
// Pela entrada do servidor do módulo (`@/modules/navigation/server`), fora do index.ts do módulo.
import { readCoordinationScopes, type ScopesClient } from ".";

const ME = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";
type Result = { data: unknown; error: unknown };
type Seen = { table: string; columns: string; filters: unknown[][] };

function fakeClient(results: Record<string, Result>) {
  const seen: Seen[] = [];
  const client = {
    from: (table: string) => ({
      select: (columns: string) => {
        const entry: Seen = { table, columns, filters: [] };
        seen.push(entry);
        const query = {
          eq: (...args: unknown[]) => (entry.filters.push(["eq", ...args]), query),
          is: (...args: unknown[]) => (entry.filters.push(["is", ...args]), query),
          in: (...args: unknown[]) => (entry.filters.push(["in", ...args]), query),
          then: (resolve: (value: Result) => unknown) => resolve(results[table] ?? { data: null, error: { code: "x" } }),
        };
        return query;
      },
    }),
  };
  return { client: client as unknown as ScopesClient, seen };
}

const spRow = {
  id: "r1",
  role: "manager",
  house_key: null,
  revoked_at: null,
  unit: { id: "u-sp", name: "São Paulo", state_code: "SP", status: "active", type: { key: "state" } },
};

describe("readCoordinationScopes", () => {
  it("lê só os próprios papéis e delegações ativos", async () => {
    const { client, seen } = fakeClient({
      role_assignments: { data: [], error: null },
      questionnaire_data_grants: { data: [], error: null },
    });
    expect(await readCoordinationScopes(client, ME)).toEqual([]);
    expect(seen.map((entry) => [entry.table, entry.filters])).toEqual([
      ["role_assignments", [["eq", "profile_id", ME], ["is", "revoked_at", null]]],
      ["questionnaire_data_grants", [["eq", "grantee_id", ME], ["is", "revoked_at", null]]],
    ]);
  });

  it("região arquivada (status da unidade) não vira tela", async () => {
    const { client } = fakeClient({
      role_assignments: { data: [{ ...spRow, unit: { ...spRow.unit, status: "archived" } }], error: null },
      questionnaire_data_grants: { data: [], error: null },
    });
    expect(await readCoordinationScopes(client, ME)).toEqual([]);
  });

  it("monta as telas com os títulos da config e marca a delegação", async () => {
    const { client } = fakeClient({
      role_assignments: { data: [spRow], error: null },
      questionnaire_data_grants: { data: [{ role_assignment_id: "r1", revoked_at: null }], error: null },
    });
    expect(await readCoordinationScopes(client, ME)).toEqual([
      {
        kind: "state",
        unitId: "u-sp",
        houseKey: null,
        title: "Coordenação estadual · SP",
        href: "/coordenacao/estadual/sp",
        hasQuestionnaireDelegation: true,
      },
    ]);
  });

  it("erro ou resposta fora do formato em qualquer leitura: null (falha fechada)", async () => {
    const failedRoles = fakeClient({
      role_assignments: { data: null, error: { code: "42501" } },
      questionnaire_data_grants: { data: [], error: null },
    });
    expect(await readCoordinationScopes(failedRoles.client, ME)).toBeNull();
    const oddGrants = fakeClient({
      role_assignments: { data: [spRow], error: null },
      questionnaire_data_grants: { data: [{ grantee_id: ME }], error: null },
    });
    expect(await readCoordinationScopes(oddGrants.client, ME)).toBeNull();
  });

  it("id de quem chama inválido: null, sem consultar", async () => {
    const { client, seen } = fakeClient({});
    expect(await readCoordinationScopes(client, "não-é-uuid")).toBeNull();
    expect(seen).toEqual([]);
  });
});
