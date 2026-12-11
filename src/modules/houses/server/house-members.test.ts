import { describe, expect, it, vi } from "vitest";
import type { CipherContext, HouseClient } from "../types";
import type { CoordinationCrypto } from "./coordination";
import { readHouseMembers } from "./house-members";

vi.mock("server-only", () => ({}));

const crypto: CoordinationCrypto = {
  encrypt: async (plain, c: CipherContext) => `enc[${c.table}.${c.column}.${c.rowId}](${plain})`,
  decrypt: async (value, c) => {
    const prefix = `enc[${c.table}.${c.column}.${c.rowId}](`;
    if (!value.startsWith(prefix)) throw new Error("aad_mismatch");
    return value.slice(prefix.length, -1);
  },
};
const A = "00000000-0000-4000-8000-000000000a01";
const B = "00000000-0000-4000-8000-000000000a02";
const UNIT = "00000000-0000-4000-8000-000000000001";

function fake(members: { data: unknown; error: unknown }) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const client: HouseClient = {
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      if (fn === "house_members_in") return members;
      if (fn === "profile_names") return { data: [{ id: A, display_name_enc: `enc[profiles.display_name_enc.${A}](Ana)` }, { id: B, display_name_enc: "lixo" }], error: null };
      return { data: null, error: { code: "42883" } };
    },
    from: () => {
      throw new Error("não lê tabela");
    },
  };
  return { client, calls };
}

describe("readHouseMembers (#540, PR 7b)", () => {
  it("lê pela RPC do papel da tela e decifra os nomes; o que não decifra fica sem nome", async () => {
    const { client, calls } = fake({
      data: [
        { profile_id: A, unit_name: "Equipe 7", accepted_at: "2026-11-20T10:00:00Z" },
        { profile_id: B, unit_name: "ABC", accepted_at: "2026-11-21T10:00:00Z" },
      ],
      error: null,
    });
    expect(await readHouseMembers(client, "atenas", UNIT, crypto)).toEqual([
      { id: A, name: "Ana", unit: "Equipe 7", since: "2026-11-20T10:00:00Z" },
      { id: B, name: null, unit: "ABC", since: "2026-11-21T10:00:00Z" },
    ]);
    expect(calls[0]).toEqual({ fn: "house_members_in", args: { p_house: "atenas", p_unit: UNIT } });
  });

  it("erro do banco, resposta fora do formato ou unidade inválida: null (a tela mostra o aviso)", async () => {
    expect(await readHouseMembers(fake({ data: null, error: { code: "42501" } }).client, "atenas", UNIT, crypto)).toBeNull();
    expect(await readHouseMembers(fake({ data: [{ profile_id: "x" }], error: null }).client, "atenas", UNIT, crypto)).toBeNull();
    const { client, calls } = fake({ data: [], error: null });
    expect(await readHouseMembers(client, "atenas", "não-é-uuid", crypto)).toBeNull();
    expect(calls).toEqual([]);
  });

  it("ninguém da casa no território: lista vazia, sem pedir nomes", async () => {
    const { client, calls } = fake({ data: [], error: null });
    expect(await readHouseMembers(client, "atenas", UNIT, crypto)).toEqual([]);
    expect(calls.map((call) => call.fn)).toEqual(["house_members_in"]);
  });
});
