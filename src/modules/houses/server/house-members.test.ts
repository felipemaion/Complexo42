import { describe, expect, it, vi } from "vitest";
import type { CipherContext, HouseClient } from "../types";
import type { CoordinationCrypto } from "./coordination";
import { endHouseMembership, readEndedHouse, readHouseMembers } from "./house-members";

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
        { profile_id: A, unit_name: "Equipe 7", accepted_at: "2026-11-20T10:00:00Z", has_role: true },
        { profile_id: B, unit_name: "ABC", accepted_at: "2026-11-21T10:00:00Z", has_role: false },
      ],
      error: null,
    });
    expect(await readHouseMembers(client, "casa-x", UNIT, crypto)).toEqual([
      { id: A, name: "Ana", unit: "Equipe 7", since: "2026-11-20T10:00:00Z", hasRole: true },
      { id: B, name: null, unit: "ABC", since: "2026-11-21T10:00:00Z", hasRole: false },
    ]);
    expect(calls[0]).toEqual({ fn: "house_members_in", args: { p_house: "casa-x", p_unit: UNIT } });
  });

  it("erro do banco, resposta fora do formato ou unidade inválida: null (a tela mostra o aviso)", async () => {
    expect(await readHouseMembers(fake({ data: null, error: { code: "42501" } }).client, "casa-x", UNIT, crypto)).toBeNull();
    expect(await readHouseMembers(fake({ data: [{ profile_id: "x" }], error: null }).client, "casa-x", UNIT, crypto)).toBeNull();
    const { client, calls } = fake({ data: [], error: null });
    expect(await readHouseMembers(client, "casa-x", "não-é-uuid", crypto)).toBeNull();
    expect(calls).toEqual([]);
  });

  it("ninguém da casa no território: lista vazia, sem pedir nomes", async () => {
    const { client, calls } = fake({ data: [], error: null });
    expect(await readHouseMembers(client, "casa-x", UNIT, crypto)).toEqual([]);
    expect(calls.map((call) => call.fn)).toEqual(["house_members_in"]);
  });
});

describe("endHouseMembership (#702)", () => {
  function rpcOnly(result: { data: unknown; error: unknown }) {
    const calls: { fn: string; args: Record<string, unknown> }[] = [];
    const client: HouseClient = {
      rpc: async (fn, args) => {
        calls.push({ fn, args });
        return result;
      },
      from: () => {
        throw new Error("não grava tabela");
      },
    };
    return { client, calls };
  }

  it("encerra pela RPC auditada, com o id da pessoa", async () => {
    const { client, calls } = rpcOnly({ data: null, error: null });
    expect(await endHouseMembership(client, A)).toEqual({ ok: true });
    expect(calls).toEqual([{ fn: "end_house_membership", args: { p_profile: A } }]);
  });

  it("id que não é uuid nem chega ao banco", async () => {
    const { client, calls } = rpcOnly({ data: null, error: null });
    expect(await endHouseMembership(client, "x")).toEqual({ ok: false, error: "invalid" });
    expect(await endHouseMembership(client, null)).toEqual({ ok: false, error: "invalid" });
    expect(calls).toEqual([]);
  });

  it("recusa do banco vira forbidden; o resto, failed", async () => {
    expect(await endHouseMembership(rpcOnly({ data: null, error: { code: "42501" } }).client, A)).toEqual({ ok: false, error: "forbidden" });
    expect(await endHouseMembership(rpcOnly({ data: null, error: { code: "XX000" } }).client, A)).toEqual({ ok: false, error: "failed" });
  });
});

describe("readEndedHouse (#702)", () => {
  function table(result: { data: unknown; error: unknown }) {
    const filters: string[] = [];
    const query = {
      eq: (c: string, v: string) => (filters.push(`eq:${c}=${v}`), query),
      is: () => query,
      not: (c: string) => (filters.push(`not:${c}`), query),
      neq: () => query,
      in: () => query,
      order: (c: string) => (filters.push(`order:${c}`), query),
      limit: () => query,
      maybeSingle: async () => result,
      then: undefined,
    };
    const client = { rpc: async () => ({ data: null, error: null }), from: () => ({ select: () => query }) } as unknown as HouseClient;
    return { client, filters };
  }

  it("a última casa encerrada por outra pessoa (a coordenação) é a que a pessoa não escolhe sozinha", async () => {
    const { client, filters } = table({ data: { house_key: "casa-x", ended_by: B, moved: false }, error: null });
    expect(await readEndedHouse(client, A)).toBe("casa-x");
    expect(filters).toEqual([`eq:profile_id=${A}`, "not:left_at", "order:left_at"]);
  });

  it("encerrada pela própria pessoa, trocada, sem vínculo encerrado ou erro: nada", async () => {
    expect(await readEndedHouse(table({ data: { house_key: "casa-x", ended_by: A, moved: false }, error: null }).client, A)).toBeNull();
    expect(await readEndedHouse(table({ data: { house_key: "casa-x", ended_by: B, moved: true }, error: null }).client, A)).toBeNull();
    expect(await readEndedHouse(table({ data: null, error: null }).client, A)).toBeNull();
    expect(await readEndedHouse(table({ data: null, error: { code: "42501" } }).client, A)).toBeNull();
  });
});
