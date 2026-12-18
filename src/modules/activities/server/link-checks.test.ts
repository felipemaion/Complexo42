// Links das redes no servidor (#742, ADR 0027): cifra cada link com o contexto da linha antes de gravar e decifra na
// leitura; o banco decide quem lê (e registra), o servidor só traduz os erros.
import { describe, expect, it, vi } from "vitest";
import { readActivityLinkNetworks, readMyActivityLinks, readResponseLinks, saveActivityLinks, type LinksClient } from "./link-checks";

vi.mock("server-only", () => ({}));

const ACTIVITY = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const PERSON = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const contexts: unknown[] = [];
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const deps = {
  log,
  encrypt: async (value: string, context: unknown) => (contexts.push(context), `enc:${value}`),
  decrypt: async (value: string, context: unknown) => {
    contexts.push(context);
    if (!value.startsWith("enc:")) throw new Error("bad");
    return value.slice(4);
  },
};

function client(answer: { data?: unknown; error?: { code: string } | null }) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const fake: LinksClient = { rpc: async (fn, args) => (calls.push({ fn, args }), { data: answer.data ?? null, error: answer.error ?? null }) };
  return { fake, calls };
}

describe("saveActivityLinks", () => {
  it("cifra cada link com a linha (atividade:pessoa:rede) e grava pela função", async () => {
    contexts.length = 0;
    const { fake, calls } = client({});
    const result = await saveActivityLinks(fake, { activityId: ACTIVITY, userId: PERSON, links: { youtube: "https://youtube.com/@p" } }, deps);
    expect(result).toEqual({ ok: true });
    expect(contexts).toEqual([{ table: "activity_response_links", column: "url_enc", rowId: `${ACTIVITY}:${PERSON}:youtube` }]);
    expect(calls).toEqual([{ fn: "set_activity_links", args: { p_activity: ACTIVITY, p_links: { youtube: "enc:https://youtube.com/@p" } } }]);
  });

  it("traduz os erros do banco", async () => {
    for (const [code, error] of [["42501", "forbidden"], ["22023", "invalid"], ["XX000", "failed"]] as const) {
      const { fake } = client({ error: { code } });
      expect(await saveActivityLinks(fake, { activityId: ACTIVITY, userId: PERSON, links: { youtube: "https://youtube.com/@p" } }, deps)).toEqual({ ok: false, error });
    }
  });
});

describe("readResponseLinks", () => {
  it("decifra cada link com a linha da pessoa lida", async () => {
    contexts.length = 0;
    const { fake, calls } = client({ data: [{ network: "youtube", url_enc: "enc:https://youtube.com/@p" }] });
    expect(await readResponseLinks(fake, ACTIVITY, PERSON, deps)).toEqual({ ok: true, links: [{ network: "youtube", url: "https://youtube.com/@p" }] });
    expect(calls[0]).toEqual({ fn: "activity_response_links_for", args: { p_activity: ACTIVITY, p_person: PERSON } });
    expect(contexts).toEqual([{ table: "activity_response_links", column: "url_enc", rowId: `${ACTIVITY}:${PERSON}:youtube` }]);
  });

  it("link que não decifra sai como nulo, com aviso no log sem o valor", async () => {
    const { fake } = client({ data: [{ network: "x", url_enc: "copiado-de-outra-linha" }] });
    expect(await readResponseLinks(fake, ACTIVITY, PERSON, deps)).toEqual({ ok: true, links: [{ network: "x", url: null }] });
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain("copiado");
  });

  it("sem permissão, no limite por hora ou com falha", async () => {
    expect(await readResponseLinks(client({ error: { code: "42501" } }).fake, ACTIVITY, PERSON, deps)).toEqual({ ok: false, error: "forbidden" });
    expect(await readResponseLinks(client({ error: { code: "54000" } }).fake, ACTIVITY, PERSON, deps)).toEqual({ ok: false, error: "limit" });
    expect(await readResponseLinks(client({ error: { code: "XX000" } }).fake, ACTIVITY, PERSON, deps)).toEqual({ ok: false, error: "failed" });
  });
});

describe("readMyActivityLinks", () => {
  it("as redes pedidas, o motivo da devolução e os próprios links, decifrados com a linha", async () => {
    contexts.length = 0;
    const { fake, calls } = client({
      data: { networks: ["youtube", "x"], return_reason: "photo_differs", links: [{ network: "youtube", url_enc: "enc:https://youtube.com/@p" }] },
    });
    await expect(readMyActivityLinks(fake, ACTIVITY, PERSON, deps)).resolves.toEqual({
      networks: ["youtube", "x"], returnReason: "photo_differs", links: { youtube: "https://youtube.com/@p" },
    });
    expect(calls).toEqual([{ fn: "my_activity_links", args: { p_activity: ACTIVITY } }]);
    expect(contexts).toEqual([{ table: "activity_response_links", column: "url_enc", rowId: `${ACTIVITY}:${PERSON}:youtube` }]);
  });

  it("sem pedido, nulo; erro do banco, nulo e registrado", async () => {
    await expect(readMyActivityLinks(client({ data: null }).fake, ACTIVITY, PERSON, deps)).resolves.toBeNull();
    log.error.mockClear();
    await expect(readMyActivityLinks(client({ error: { code: "XX000" } }).fake, ACTIVITY, PERSON, deps)).resolves.toBeNull();
    expect(log.error).toHaveBeenCalledWith("activity_links_read_failed", { reason: "XX000" });
  });

  it("link que não decifra fica vazio, para a pessoa preencher de novo", async () => {
    const { fake } = client({ data: { networks: ["youtube"], return_reason: null, links: [{ network: "youtube", url_enc: "outra-linha" }] } });
    await expect(readMyActivityLinks(fake, ACTIVITY, PERSON, deps)).resolves.toEqual({ networks: ["youtube"], returnReason: null, links: {} });
  });
});

describe("readActivityLinkNetworks", () => {
  it("as redes pedidas; sem pedido ou com falha, vazio", async () => {
    const { fake, calls } = client({ data: ["youtube", "x"] });
    await expect(readActivityLinkNetworks(fake, ACTIVITY)).resolves.toEqual(["youtube", "x"]);
    expect(calls).toEqual([{ fn: "activity_link_networks", args: { p_activity: ACTIVITY } }]);
    await expect(readActivityLinkNetworks(client({ data: null }).fake, ACTIVITY)).resolves.toEqual([]);
    await expect(readActivityLinkNetworks(client({ error: { code: "XX000" } }).fake, ACTIVITY)).resolves.toEqual([]);
  });
});
