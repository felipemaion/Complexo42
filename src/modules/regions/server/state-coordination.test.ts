// Coordenação estadual no servidor (#541): só a coordenação nacional lê; quem não é recebe null, sem ler nada mais. Os
// estados (unidades com sigla) vêm com quem é gestor de cada um e o nome decifrado no servidor. Só papel ativo, de
// gestor e fora de casa; erro do banco é falha visível.
import { describe, expect, it, vi } from "vitest";
import { readStateCoordination, type StateCoordinationClient } from "./state-coordination";

vi.mock("server-only", () => ({}));

const ME = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";
const SP = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const AC = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const ANA = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";
const ROLE = "6a1d9b2f-3c4e-4d6f-9a0b-1c2d3e4f5a6b";

type Answer = { data: unknown; error?: unknown };
type Read = { table: string; filters: unknown[][] };

/** Cliente falso: cada leitura de uma tabela consome a próxima resposta da fila dela. */
function fakeClient(tables: Record<string, Answer[]>) {
  const reads: Read[] = [];
  const client = {
    from: (table: string) => ({
      select: () => {
        const read: Read = { table, filters: [] };
        reads.push(read);
        const answer = tables[table]?.shift() ?? { data: [] };
        const chain = {
          eq: (...args: unknown[]) => (read.filters.push(["eq", ...args]), chain),
          in: (...args: unknown[]) => (read.filters.push(["in", ...args]), chain),
          is: (...args: unknown[]) => (read.filters.push(["is", ...args]), chain),
          not: (...args: unknown[]) => (read.filters.push(["not", ...args]), chain),
          order: () => chain,
          then: (resolve: (value: unknown) => unknown) => resolve({ data: answer.data, error: answer.error ?? null }),
        };
        return chain;
      },
    }),
  };
  return { client: client as unknown as StateCoordinationClient, reads };
}

const national = { data: [{ unit: { status: "active", type: { key: "national" } } }] };
const decrypt = async (value: string) => `nome:${value}`;

describe("readStateCoordination", () => {
  it("a nacional: cada estado com quem o coordena; o nome vem decifrado", async () => {
    const { client, reads } = fakeClient({
      role_assignments: [national, { data: [{ id: ROLE, profile_id: ANA, unit_id: SP, granted_at: "2026-12-01T12:00:00Z" }] }],
      units: [{ data: [{ id: AC, name: "Acre", state_code: "AC" }, { id: SP, name: "São Paulo", state_code: "SP" }] }],
      profiles: [{ data: [{ id: ANA, display_name_enc: "cifrado", state_code: "RJ" }] }],
    });
    expect(await readStateCoordination(client, ME, decrypt)).toEqual([
      { id: AC, code: "AC", name: "Acre", coordinators: [] },
      {
        id: SP,
        code: "SP",
        name: "São Paulo",
        coordinators: [{ assignmentId: ROLE, name: "nome:cifrado", grantedAt: "2026-12-01T12:00:00Z", homeState: "RJ" }],
      },
    ]);
    const [own, managers] = reads.filter((read) => read.table === "role_assignments");
    expect(own?.filters).toEqual(
      expect.arrayContaining([["eq", "profile_id", ME], ["eq", "role", "manager"], ["is", "revoked_at", null], ["is", "house_key", null]]),
    );
    expect(managers?.filters).toEqual(
      expect.arrayContaining([["eq", "role", "manager"], ["is", "revoked_at", null], ["is", "house_key", null], ["in", "unit_id", [AC, SP]]]),
    );
  });

  it("S4: a UF de casa vem da mesma linha do perfil que dá o nome; perfil que a RLS esconde ou incompleto fica sem UF", async () => {
    const BIA = "3c4d5e6f-7a8b-4c9d-0e1f-2a3b4c5d6e7f";
    const { client } = fakeClient({
      role_assignments: [
        national,
        {
          data: [
            { id: ROLE, profile_id: ANA, unit_id: SP, granted_at: "2026-12-01T12:00:00Z" },
            { id: AC, profile_id: BIA, unit_id: SP, granted_at: "2026-12-02T12:00:00Z" },
          ],
        },
      ],
      units: [{ data: [{ id: SP, name: "São Paulo", state_code: "SP" }] }],
      profiles: [{ data: [{ id: ANA, display_name_enc: null, state_code: null }] }],
    });
    const [sp] = (await readStateCoordination(client, ME, decrypt)) ?? [];
    expect(sp?.coordinators.map((person) => person.homeState)).toEqual([null, null]);
  });

  it("o gestor estadual é recusado: null, sem ler estados, papéis de outros nem nomes", async () => {
    const { client, reads } = fakeClient({ role_assignments: [{ data: [{ unit: { status: "active", type: { key: "state" } } }] }] });
    expect(await readStateCoordination(client, ME, decrypt)).toBeNull();
    expect(reads.map((read) => read.table)).toEqual(["role_assignments"]);
  });

  it("papel nacional numa unidade arquivada não vale; id que não é uuid é recusado antes do banco", async () => {
    const archived = fakeClient({ role_assignments: [{ data: [{ unit: { status: "archived", type: { key: "national" } } }] }] });
    expect(await readStateCoordination(archived.client, ME, decrypt)).toBeNull();
    const odd = fakeClient({});
    await expect(readStateCoordination(odd.client, "não-é-uuid", decrypt)).rejects.toThrow();
    expect(odd.reads).toEqual([]);
  });

  it("sem estado: não lê papéis dos estados nem nomes", async () => {
    const { client, reads } = fakeClient({ role_assignments: [national], units: [{ data: [] }] });
    expect(await readStateCoordination(client, ME, decrypt)).toEqual([]);
    expect(reads.map((read) => read.table)).toEqual(["role_assignments", "units"]);
  });

  it("erro do banco, sigla fora do formato ou erro nos papéis: falha visível, nunca lista vazia", async () => {
    const failed = fakeClient({ role_assignments: [national], units: [{ data: null, error: { code: "42501" } }] });
    await expect(readStateCoordination(failed.client, ME, decrypt)).rejects.toThrow(/states/);
    const odd = fakeClient({ role_assignments: [national], units: [{ data: [{ id: SP, name: "São Paulo", state_code: "s" }] }] });
    await expect(readStateCoordination(odd.client, ME, decrypt)).rejects.toThrow(/shape/);
    const managers = fakeClient({
      role_assignments: [national, { data: null, error: { code: "57014" } }],
      units: [{ data: [{ id: SP, name: "São Paulo", state_code: "SP" }] }],
    });
    await expect(readStateCoordination(managers.client, ME, decrypt)).rejects.toThrow(/state_managers/);
    const own = fakeClient({ role_assignments: [{ data: null, error: { code: "57014" } }] });
    await expect(readStateCoordination(own.client, ME, decrypt)).rejects.toThrow(/own_roles/);
  });
});
