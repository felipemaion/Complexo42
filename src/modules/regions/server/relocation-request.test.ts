import { describe, expect, it } from "vitest";
import type { RegionsClient } from "./regions";
import {
  cancelRelocationRequest,
  decideRelocationRequest,
  readMyRelocationRequests,
  readRelocationRequestOptions,
  readRelocationsToDecide,
  readRequestable,
  requestRelocation,
} from "./relocation-request";

const P = "00000000-0000-4000-8000-000000000001";
const T = "00000000-0000-4000-8000-000000000002";
const R = "00000000-0000-4000-8000-000000000003";
const Q = "00000000-0000-4000-8000-000000000004";

function client(answer: { data?: unknown; error?: unknown }) {
  const calls: { fn: string; args: unknown }[] = [];
  const fake = { rpc: (fn: string, args: unknown) => (calls.push({ fn, args }), Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null })) };
  return { client: fake as unknown as RegionsClient, calls };
}
const decrypt = (async (value: string, context: { rowId: string }) => {
  if (value === "ruim") throw new Error("não decifra");
  return `${value}@${context.rowId}`;
}) as never;

describe("readRelocationRequestOptions", () => {
  const row = { name_enc: "enc", current: "Região A", blocking_role: null, has_pending: false, targets: [{ id: T, name: "Região B", state: "SP", is_state: false }] };
  it("decifra o nome e agrupa os destinos", async () => {
    expect(await readRelocationRequestOptions(client({ data: row }).client, P, decrypt)).toEqual({
      ok: true,
      options: { name: `enc@${P}`, current: "Região A", blockingRole: null, hasPending: false, groups: [{ state: "SP", targets: [{ id: T, name: "Região B", isState: false }] }] },
    });
  });
  it("nulo ou id inválido: não pode pedir", async () => {
    expect(await readRelocationRequestOptions(client({}).client, P, decrypt)).toEqual({ ok: false, error: "forbidden" });
    const bad = client({ data: row });
    expect(await readRelocationRequestOptions(bad.client, "x", decrypt)).toEqual({ ok: false, error: "forbidden" });
    expect(bad.calls).toEqual([]);
  });
  it("erro ou forma estranha: falha", async () => {
    expect(await readRelocationRequestOptions(client({ error: { code: "XX000" } }).client, P, decrypt)).toEqual({ ok: false, error: "failed" });
    expect(await readRelocationRequestOptions(client({ data: { current: 1 } }).client, P, decrypt)).toEqual({ ok: false, error: "failed" });
  });
});

describe("readRequestable", () => {
  it("só quem o banco devolve; ninguém na busca, nem consulta", async () => {
    expect(await readRequestable(client({ data: [P] }).client, [P, T])).toEqual(new Set([P]));
    const empty = client({ data: [P] });
    expect(await readRequestable(empty.client, [])).toEqual(new Set());
    expect(empty.calls).toEqual([]);
  });
  it("erro: ninguém ganha o link", async () => expect(await readRequestable(client({ error: { code: "XX000" } }).client, [P])).toEqual(new Set()));
});

describe("readRelocationsToDecide", () => {
  const row = {
    id: R, profile_id: P, name_enc: "enc", from_name: "Região A", to_id: T, to_name: "Região B", reason: "house_balance", reason_note: null,
    requester_id: Q, requester_name_enc: "coord", created_at: "2026-12-22T12:00:00Z", expires_at: "2027-01-05T12:00:00Z",
  };
  it("decifra a pessoa e quem pediu, cada nome com o próprio contexto", async () => {
    const [item] = (await readRelocationsToDecide(client({ data: [row] }).client, decrypt))!;
    expect(item).toMatchObject({ id: R, personId: P, name: `enc@${P}`, requester: `coord@${Q}`, toId: T, reason: "house_balance" });
  });
  it("nome que não decifra e pedido sem autor viram nulo, sem derrubar a fila", async () => {
    const [item] = (await readRelocationsToDecide(client({ data: [{ ...row, name_enc: "ruim", requester_id: null, requester_name_enc: null }] }).client, decrypt))!;
    expect(item).toMatchObject({ name: null, requester: null });
  });
  it("erro é nulo, não fila vazia", async () => expect(await readRelocationsToDecide(client({ error: { code: "XX000" } }).client, decrypt)).toBeNull());
});

describe("readMyRelocationRequests", () => {
  it("o aprovado vem sem o nome de quem já não acompanha", async () => {
    const row = { id: R, profile_id: P, name_enc: null, from_name: "Região A", to_name: "Região B", reason: "proximity", reason_note: null, status: "approved", created_at: "a", closed_at: "b" };
    expect(await readMyRelocationRequests(client({ data: [row] }).client, decrypt)).toEqual([
      { id: R, name: null, from: "Região A", to: "Região B", reason: "proximity", note: null, status: "approved", createdAt: "a", closedAt: "b" },
    ]);
  });
  it("erro é nulo", async () => expect(await readMyRelocationRequests(client({ error: {} }).client, decrypt)).toBeNull());
});

describe("gravações", () => {
  it("pedir, cancelar, aprovar e recusar chamam a função certa", async () => {
    const { client: c, calls } = client({});
    expect(await requestRelocation(c, { person: P, to: T, reason: "team_size", note: null })).toEqual({ ok: true });
    await cancelRelocationRequest(c, R);
    await decideRelocationRequest(c, R, true);
    await decideRelocationRequest(c, R, false);
    expect(calls).toEqual([
      { fn: "request_relocation", args: { p_person: P, p_to: T, p_reason: "team_size", p_note: null } },
      { fn: "cancel_relocation_request", args: { p_request: R } },
      { fn: "decide_relocation_request", args: { p_request: R, p_approve: true } },
      { fn: "decide_relocation_request", args: { p_request: R, p_approve: false } },
    ]);
  });
  it("o erro do banco vira código curto", async () =>
    expect(await decideRelocationRequest(client({ error: { code: "PT409", message: "relocation_request_closed" } }).client, R, true)).toEqual({ ok: false, error: "closed" }));
});
