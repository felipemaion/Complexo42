// Pedido de contato no servidor (#534): a regra é do banco (supabase/tests/contact_requests*.test.sql). Aqui: o servidor
// chama as funções certas com o JWT da pessoa, traduz os códigos de erro em resultados da tela e não loga valores.
import { describe, expect, it } from "vitest";
import { createLogger } from "@/server/log";
import {
  decideContactRequest,
  listReceivedContactRequests,
  readContactRequestState,
  requestContact,
  revokeContactRequest,
} from "./contact-requests";
import type { ProfileDbClient } from "../types";

const OWNER = "5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d";
const REQ = "7d1c0a2b-9e8f-4a6b-8c5d-3e2f1a0b9c8d";
const NOW = new Date("2026-12-11T12:00:00Z");

type Result = { data: unknown; error: unknown };

function fakeClient(rpc: (fn: string, args: Record<string, unknown>) => Result, rows: Result = { data: [], error: null }) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const filters: unknown[][] = [];
  const query = {
    select: () => query,
    eq: (...args: unknown[]) => (filters.push(["eq", ...args]), query),
    in: (...args: unknown[]) => (filters.push(["in", ...args]), query),
    then: (resolve: (r: Result) => unknown) => resolve(rows),
  };
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => (calls.push({ fn, args }), rpc(fn, args)),
    from: (table: string) => (filters.push(["from", table]), query),
  } as unknown as ProfileDbClient;
  return { client, calls, filters };
}

const logs = () => {
  const lines: string[] = [];
  return { lines, deps: { log: createLogger(undefined, (line) => lines.push(line)) } };
};

describe("readContactRequestState", () => {
  it("chama contact_request_state com o dono e lê o estado", async () => {
    const { client, calls } = fakeClient(() => ({ data: [{ request_id: null, state: "none", kinds: [], can_request: true, retry_at: null }], error: null }));
    expect(await readContactRequestState(client, OWNER)).toEqual({ state: "none", kinds: [], canRequest: true, retryAt: null });
    expect(calls).toEqual([{ fn: "contact_request_state", args: { p_owner: OWNER } }]);
  });
  it("erro ou id inválido: null (o cartão não aparece)", async () => {
    const { client, calls } = fakeClient(() => ({ data: null, error: { code: "XX000" } }));
    expect(await readContactRequestState(client, OWNER)).toBeNull();
    expect(await readContactRequestState(client, "x")).toBeNull();
    expect(calls).toHaveLength(1);
  });
});

describe("requestContact", () => {
  it("pede pela função de um argumento (o banco usa a equipe de quem pede)", async () => {
    const { client, calls } = fakeClient(() => ({ data: "id", error: null }));
    expect(await requestContact(client, OWNER)).toEqual({ status: "sent" });
    expect(calls).toEqual([{ fn: "request_contact", args: { p_owner: OWNER } }]);
  });
  it.each([
    ["PT409", "exists"],
    ["PT422", "unavailable"],
    ["XX000", "failed"],
  ] as const)("%s vira %s, e o log leva só o código", async (code, status) => {
    const { client } = fakeClient(() => ({ data: null, error: { code, message: `segredo ${OWNER}` } }));
    const { lines, deps } = logs();
    expect(await requestContact(client, OWNER, deps)).toEqual({ status });
    expect(lines.join("\n")).not.toContain(OWNER);
  });
  it("id inválido nem chama o banco", async () => {
    const { client, calls } = fakeClient(() => ({ data: "id", error: null }));
    expect(await requestContact(client, "1 or 1=1")).toEqual({ status: "unavailable" });
    expect(calls).toHaveLength(0);
  });
});

describe("listReceivedContactRequests", () => {
  it("lê só os do dono, pendentes ou liberados, e esconde o pendente expirado", async () => {
    const rows = [
      { id: OWNER, requester_id: REQ, status: "pending", kinds: [], created_at: "2026-12-01T12:00:00Z" },
      { id: REQ, requester_id: REQ, status: "pending", kinds: [], created_at: "2026-12-10T12:00:00Z" },
    ];
    const { client, filters } = fakeClient(() => ({ data: null, error: null }), { data: rows, error: null });
    const list = await listReceivedContactRequests(client, OWNER, NOW);
    expect(list.map((r) => r.id)).toEqual([REQ]);
    expect(filters).toEqual([
      ["from", "contact_requests"],
      ["eq", "owner_id", OWNER],
      ["in", "status", ["pending", "granted"]],
    ]);
  });
  it("erro na leitura sobe (a página mostra o erro)", async () => {
    const { client } = fakeClient(() => ({ data: null, error: null }), { data: null, error: { code: "42501" } });
    await expect(listReceivedContactRequests(client, OWNER, NOW)).rejects.toThrow("contact_requests_read_failed:42501");
  });
});

describe("decideContactRequest", () => {
  it("libera com os tipos", async () => {
    const { client, calls } = fakeClient(() => ({ data: null, error: null }));
    expect(await decideContactRequest(client, { id: OWNER, grant: true, kinds: ["whatsapp"] })).toEqual({ status: "granted" });
    expect(calls).toEqual([{ fn: "decide_contact_request", args: { p_request: OWNER, p_grant: true, p_kinds: ["whatsapp"] } }]);
  });
  it("recusa", async () => {
    const { client } = fakeClient(() => ({ data: null, error: null }));
    expect(await decideContactRequest(client, { id: OWNER, grant: false, kinds: [] })).toEqual({ status: "refused" });
  });
  it("liberar sem tipo nem chama o banco", async () => {
    const { client, calls } = fakeClient(() => ({ data: null, error: null }));
    expect(await decideContactRequest(client, { id: OWNER, grant: true, kinds: [] })).toEqual({ status: "no_kinds" });
    expect(calls).toHaveLength(0);
  });
  it.each([
    ["PT409", "closed"],
    ["PT422", "closed"],
    ["XX000", "failed"],
  ] as const)("%s vira %s", async (code, status) => {
    const { client } = fakeClient(() => ({ data: null, error: { code } }));
    expect(await decideContactRequest(client, { id: OWNER, grant: false, kinds: [] })).toEqual({ status });
  });
});

describe("revokeContactRequest", () => {
  it("revoga pelo id", async () => {
    const { client, calls } = fakeClient(() => ({ data: null, error: null }));
    expect(await revokeContactRequest(client, OWNER)).toEqual({ status: "revoked" });
    expect(calls).toEqual([{ fn: "revoke_contact_request", args: { p_request: OWNER } }]);
  });
  it("já encerrado ou id inválido: closed", async () => {
    const { client, calls } = fakeClient(() => ({ data: null, error: { code: "PT422" } }));
    expect(await revokeContactRequest(client, OWNER)).toEqual({ status: "closed" });
    expect(await revokeContactRequest(client, "x")).toEqual({ status: "closed" });
    expect(calls).toHaveLength(1);
  });
});
