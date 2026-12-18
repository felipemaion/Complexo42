// Remanejamento no servidor (#743): as opções da tela, a gravação, o link da busca e o aviso da própria pessoa. Erro do
// banco vira código curto; nada do texto do banco sobe além do papel conhecido.
import { describe, expect, it } from "vitest";
import type { RegionsClient } from "./regions";
import { readMyRelocation, readRelocatable, readRelocationOptions, readRelocationPreview, relocatePerson } from "./relocation";

const P = "00000000-0000-4000-8000-000000000001";
const T = "00000000-0000-4000-8000-000000000002";

function client(answer: { data?: unknown; error?: unknown }) {
  const calls: { fn: string; args: unknown }[] = [];
  const fake = { rpc: (fn: string, args: unknown) => (calls.push({ fn, args }), Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null })) };
  return { client: fake as unknown as RegionsClient, calls };
}

const decrypt = async (value: string, context: { rowId: string }) => `${value}@${context.rowId}`;

describe("readRelocationOptions", () => {
  it("decifra o nome com o contexto do perfil e agrupa os destinos", async () => {
    const { client: c, calls } = client({
      data: { name_enc: "enc", current: "Região A", blocking_role: null, targets: [{ id: T, name: "Região B", state: "SP", is_state: false }] },
    });
    const options = await readRelocationOptions(c, P, decrypt as never);
    expect(calls).toEqual([{ fn: "relocation_options", args: { p_person: P } }]);
    expect(options).toEqual({
      ok: true,
      options: { name: `enc@${P}`, current: "Região A", blockingRole: null, groups: [{ state: "SP", targets: [{ id: T, name: "Região B", isState: false }] }] },
    });
  });
  it("nulo: não pode remanejar", async () => expect(await readRelocationOptions(client({ data: null }).client, P, decrypt as never)).toEqual({ ok: false, error: "forbidden" }));
  it("id inválido nem vai ao banco", async () => {
    const { client: c, calls } = client({});
    expect(await readRelocationOptions(c, "x", decrypt as never)).toEqual({ ok: false, error: "forbidden" });
    expect(calls).toEqual([]);
  });
  it("erro do banco é falha", async () => expect(await readRelocationOptions(client({ error: { code: "XX000" } }).client, P, decrypt as never)).toEqual({ ok: false, error: "failed" }));
  it("papel fora da lista não chega à tela", async () => {
    const result = await readRelocationOptions(client({ data: { name_enc: null, current: "A", blocking_role: "x", targets: [] } }).client, P, decrypt as never);
    expect(result.ok && result.options.blockingRole).toBeNull();
  });
});

describe("readRelocationPreview", () => {
  it("a equipe que a pessoa deixa e as tarefas abertas", async () => {
    const { client: c, calls } = client({ data: { team: "Equipe A", leaves_team: true, open_tasks: 2 } });
    expect(await readRelocationPreview(c, P, T)).toEqual({ team: "Equipe A", leavesTeam: true, openTasks: 2 });
    expect(calls).toEqual([{ fn: "relocation_preview", args: { p_person: P, p_to: T } }]);
  });
  it("nulo, erro ou forma estranha: sem prévia", async () => {
    expect(await readRelocationPreview(client({ data: null }).client, P, T)).toBeNull();
    expect(await readRelocationPreview(client({ error: { code: "XX000" } }).client, P, T)).toBeNull();
    expect(await readRelocationPreview(client({ data: { team: 1 } }).client, P, T)).toBeNull();
  });
  it("id inválido nem vai ao banco", async () => {
    const { client: c, calls } = client({});
    expect(await readRelocationPreview(c, P, "x")).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe("relocatePerson", () => {
  it("chama relocate_person", async () => {
    const { client: c, calls } = client({});
    expect(await relocatePerson(c, P, T)).toEqual({ ok: true });
    expect(calls).toEqual([{ fn: "relocate_person", args: { p_person: P, p_to: T } }]);
  });
  it("papel na origem", async () =>
    expect(await relocatePerson(client({ error: { code: "22023", message: "role_at_origin:monitor" } }).client, P, T)).toEqual({ ok: false, error: "role", role: "monitor" }));
});

describe("readRelocatable", () => {
  it("devolve o conjunto", async () => {
    const { client: c, calls } = client({ data: [P] });
    expect(await readRelocatable(c, [P, T])).toEqual(new Set([P]));
    expect(calls).toEqual([{ fn: "relocatable_people", args: { p_ids: [P, T] } }]);
  });
  it("sem ninguém, nem vai ao banco", async () => {
    const { client: c, calls } = client({});
    expect(await readRelocatable(c, [])).toEqual(new Set());
    expect(calls).toEqual([]);
  });
  it("falha: ninguém ganha o link", async () => expect(await readRelocatable(client({ error: { code: "XX000" } }).client, [P])).toEqual(new Set()));
});

describe("readMyRelocation", () => {
  it("a unidade e a data", async () =>
    expect(await readMyRelocation(client({ data: [{ unit_name: "Região B", relocated_at: "2026-12-18T10:00:00+00:00" }] }).client)).toEqual({ unit: "Região B", at: "2026-12-18T10:00:00+00:00" }));
  it("sem remanejamento recente", async () => expect(await readMyRelocation(client({ data: [] }).client)).toBeNull());
  it("falha não derruba a página", async () => expect(await readMyRelocation(client({ error: { code: "XX000" } }).client)).toBeNull());
});
