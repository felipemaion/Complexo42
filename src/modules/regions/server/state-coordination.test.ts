// Coordenação estadual no servidor (#541): os estados (unidades com sigla) e quem é gestor de cada um, com o nome
// decifrado no servidor. Só papel ativo, de gestor e fora de casa; erro do banco é falha visível.
import { describe, expect, it, vi } from "vitest";
import { readStateCoordination, type StateCoordinationClient } from "./state-coordination";

vi.mock("server-only", () => ({}));

const SP = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const AC = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const ANA = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";
const ROLE = "6a1d9b2f-3c4e-4d6f-9a0b-1c2d3e4f5a6b";

type Read = { table: string; filters: unknown[][] };

function fakeClient(tables: Record<string, { data: unknown; error?: unknown }>) {
  const reads: Read[] = [];
  const client = {
    from: (table: string) => ({
      select: () => {
        const read: Read = { table, filters: [] };
        reads.push(read);
        const chain = {
          eq: (...args: unknown[]) => (read.filters.push(["eq", ...args]), chain),
          in: (...args: unknown[]) => (read.filters.push(["in", ...args]), chain),
          is: (...args: unknown[]) => (read.filters.push(["is", ...args]), chain),
          not: (...args: unknown[]) => (read.filters.push(["not", ...args]), chain),
          order: () => chain,
          then: (resolve: (value: unknown) => unknown) => resolve({ data: tables[table]?.data ?? [], error: tables[table]?.error ?? null }),
        };
        return chain;
      },
    }),
  };
  return { client: client as unknown as StateCoordinationClient, reads };
}

const decrypt = async (value: string) => `nome:${value}`;

describe("readStateCoordination", () => {
  it("cada estado com quem o coordena; o nome vem decifrado", async () => {
    const { client, reads } = fakeClient({
      units: { data: [{ id: AC, name: "Acre", state_code: "AC" }, { id: SP, name: "São Paulo", state_code: "SP" }] },
      role_assignments: { data: [{ id: ROLE, profile_id: ANA, unit_id: SP, granted_at: "2026-12-01T12:00:00Z" }] },
      profiles: { data: [{ id: ANA, display_name_enc: "cifrado" }] },
    });
    expect(await readStateCoordination(client, decrypt)).toEqual([
      { id: AC, code: "AC", name: "Acre", coordinators: [] },
      { id: SP, code: "SP", name: "São Paulo", coordinators: [{ assignmentId: ROLE, name: "nome:cifrado", grantedAt: "2026-12-01T12:00:00Z" }] },
    ]);
    const roles = reads.find((read) => read.table === "role_assignments");
    expect(roles?.filters).toEqual(
      expect.arrayContaining([
        ["eq", "role", "manager"],
        ["is", "revoked_at", null],
        ["is", "house_key", null],
        ["in", "unit_id", [AC, SP]],
      ]),
    );
  });

  it("sem estado: não lê papéis nem nomes", async () => {
    const { client, reads } = fakeClient({ units: { data: [] } });
    expect(await readStateCoordination(client, decrypt)).toEqual([]);
    expect(reads.map((read) => read.table)).toEqual(["units"]);
  });

  it("erro do banco ou sigla fora do formato: falha visível, nunca lista vazia", async () => {
    const failed = fakeClient({ units: { data: null, error: { code: "42501" } } });
    await expect(readStateCoordination(failed.client, decrypt)).rejects.toThrow(/states/);
    const odd = fakeClient({ units: { data: [{ id: SP, name: "São Paulo", state_code: "s" }] } });
    await expect(readStateCoordination(odd.client, decrypt)).rejects.toThrow(/shape/);
  });
});
