// Telas da trilha da série inicial (#762): o que cada formulário manda ao banco e para onde volta.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { instance } from "@config/instance";

const calls: { fn: string; args: Record<string, unknown> }[] = [];
let failure: { code: string } | null = null;
const client = {
  rpc: async (fn: string, args: Record<string, unknown>) => {
    calls.push({ fn, args });
    return { data: null, error: failure };
  },
};

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d" }, client: {} }) }));
vi.mock("@/modules/houses", async (original) => ({
  ...(await original<typeof import("@/modules/houses")>()),
  sessionHouseClient: async () => client,
}));
vi.mock("@/server/crypto", () => ({ encryptField: async (v: string) => `enc:${v}`, decryptField: async (v: string) => v.slice(4) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock("@/server/log", () => ({ log: { info: () => {}, warn: () => {}, error: () => {} } }));

const { saveSeriesItemAction } = await import("./series-actions");

function form(fields: Record<string, string | string[]>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) for (const v of [value].flat()) data.append(key, v);
  return data;
}

beforeEach(() => {
  calls.length = 0;
  failure = null;
});

describe("saveSeriesItemAction", () => {
  it("colunas marcadas vão como lista e entregam", async () => {
    await expect(saveSeriesItemAction(null, form({ item: "columns", coluna: ["nature", "health", "technology"] }))).rejects.toThrow("redirect:/casa?trilha_ok=sent&trilha_etapa=columns");
    expect(calls).toEqual([{ fn: "save_series_item", args: { p_item: "columns", p_value: ["nature", "health", "technology"], p_deliver: true } }]);
  });

  it('"salvar sem enviar" não entrega', async () => {
    await expect(saveSeriesItemAction(null, form({ item: "analysis", valor: "Luz boa.", enviar: "nao" }))).rejects.toThrow("redirect:/casa?trilha_ok=saved&trilha_etapa=analysis");
    expect(calls[0]?.args).toEqual({ p_item: "analysis", p_value: "enc:Luz boa.", p_deliver: false });
  });

  it("entrada inválida devolve o erro e o que foi digitado, sem chamar o banco", async () => {
    const errors = instance.series.trail.text.errors;
    expect(await saveSeriesItemAction(null, form({ item: "columns", coluna: ["x"] }))).toEqual({ error: errors.invalid, values: { links: {}, columns: ["x"], text: "" } });
    const links = { link_youtube: "https://youtube.com.golpe.example/x", link_x: "https://x.com/pessoa" };
    expect(await saveSeriesItemAction(null, form({ item: "networks", ...links }))).toMatchObject({ values: { links: { youtube: links.link_youtube, x: links.link_x } } });
    expect(calls).toEqual([]);
  });

  it("recusa do banco vira o erro da tela, e o texto não se perde", async () => {
    failure = { code: "C8103" };
    expect(await saveSeriesItemAction(null, form({ item: "analysis", valor: "Luz boa.\r\nFala curta." }))).toEqual({
      error: instance.series.trail.text.errors.state,
      values: { links: {}, columns: [], text: "Luz boa.\r\nFala curta." },
    });
  });
});
