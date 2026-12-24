import { describe, expect, it, vi } from "vitest";
import { readSeriesTrail, reviewSeriesItem, saveSeriesItem, setSeriesVideo } from "./series-trail";

const me = "11111111-1111-4111-8111-111111111111";
const client = (result: { data?: unknown; error?: unknown } = {}) => {
  const rpc = vi.fn().mockResolvedValue({ data: null, error: null, ...result });
  return { client: { rpc } as never, rpc };
};
type Context = { table: string; column: string; rowId: string };
const deps = {
  encrypt: async (value: string, c: Context) => `enc:${c.column}:${c.rowId}:${value}`,
  decrypt: async (value: string, c: Context) => value.replace(`enc:${c.column}:${c.rowId}:`, ""),
};
const networks = [{ key: "youtube", label: "YouTube", hosts: ["youtube.com"] }];
const save = async (item: string, value: unknown, db = client()) => {
  const result = await saveSeriesItem(db.client, { userId: me, item, value, deliver: true }, { ...deps, networks });
  return { result, rpc: db.rpc };
};

describe("trilha da série inicial no servidor (#762)", () => {
  it("cifra cada link com o contexto da linha", async () => {
    const { result, rpc } = await save("networks", { link_youtube: "https://youtube.com/@perfil" });
    expect(result).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("save_series_item", {
      p_item: "networks",
      p_value: { youtube: `enc:url_enc:${me}_youtube:https://youtube.com/@perfil` },
      p_deliver: true,
    });
  });

  it("cifra a análise e aceita colunas e motivo como chaves", async () => {
    expect((await save("analysis", "  Luz boa.  ")).rpc).toHaveBeenCalledWith("save_series_item", {
      p_item: "analysis",
      p_value: `enc:analysis_enc:${me}:Luz boa.`,
      p_deliver: true,
    });
    expect((await save("columns", ["nature", "health", "technology"])).result).toEqual({ ok: true });
    expect((await save("old_profile", "has_audience")).result).toEqual({ ok: true });
  });

  it("a quebra de linha do formulário conta um caractere, como no campo", async () => {
    const text = `${"a".repeat(3979)}${"\r\n".repeat(20)}b`;
    const { result, rpc } = await save("analysis", text);
    expect(result).toEqual({ ok: true });
    expect(rpc.mock.calls[0]?.[1].p_value).toBe(`enc:analysis_enc:${me}:${text.replaceAll("\r\n", "\n")}`);
    expect((await save("analysis", `${text}c`)).result).toEqual({ ok: false, error: "invalid" });
  });

  it.each([
    ["networks", { link_youtube: "https://youtube.com.golpe.example/x" }],
    ["columns", ["nature", "nature"]],
    ["columns", ["nature", "health", "technology", "politics_law"]],
    ["columns", ["inventada"]],
    ["analysis", "x".repeat(4001)],
    ["analysis", "   "],
    ["old_profile", "texto livre"],
    ["outro", "x"],
  ])("entrada inválida de %s não chega ao banco", async (item, value) => {
    const { result, rpc } = await save(item, value);
    expect(result).toEqual({ ok: false, error: "invalid" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["C8103", "state"],
    ["42501", "forbidden"],
    ["XX000", "failed"],
  ])("recusa %s vira %s", async (code, error) => {
    expect((await save("old_profile", "other", client({ error: { code } }))).result).toEqual({ ok: false, error });
  });

  it("quem confirma recebe os textos decifrados; sem permissão ou fora da trilha, nulo", async () => {
    const data = {
      due_at: "2027-01-10T00:00:00+00:00",
      final_at: "2027-04-10T00:00:00+00:00",
      video_url: "https://youtu.be/analise",
      items: [{ item: "analysis", status: "delivered", return_reason: null, columns: null, analysis_enc: `enc:analysis_enc:${me}:texto`, profile_reason: null, keep_until: "2027-05-10T00:00:00+00:00" }],
      links: [{ network: "youtube", url_enc: `enc:url_enc:${me}_youtube:https://youtube.com/@perfil` }],
    };
    const read = await readSeriesTrail(client({ data }).client, me, deps);
    expect(read?.items[0]).toMatchObject({ analysis: "texto", keepUntil: "2027-05-10T00:00:00+00:00" });
    expect(read?.videoUrl).toBe("https://youtu.be/analise");
    expect(read?.links).toEqual([{ network: "youtube", url: "https://youtube.com/@perfil" }]);
    expect(await readSeriesTrail(client({ error: { code: "42501" } }).client, me, deps)).toBeNull();
    expect(await readSeriesTrail(client().client, me, deps)).toBeNull();
  });

  it("confirma e devolve só com motivo da lista", async () => {
    const db = client();
    expect(await reviewSeriesItem(db.client, me, "networks", null)).toEqual({ ok: true });
    expect(db.rpc).toHaveBeenCalledWith("review_series_item", { p_person: me, p_item: "networks", p_reason: null });
    expect(await reviewSeriesItem(db.client, me, "networks", "porque sim")).toEqual({ ok: false, error: "invalid" });
  });

  it("o vídeo é da pessoa; vazio apaga", async () => {
    const db = client();
    expect(await setSeriesVideo(db.client, me, " https://youtu.be/analise ")).toEqual({ ok: true });
    expect(db.rpc).toHaveBeenLastCalledWith("set_series_video", { p_person: me, p_url: "https://youtu.be/analise" });
    await setSeriesVideo(db.client, me, "  ");
    expect(db.rpc).toHaveBeenLastCalledWith("set_series_video", { p_person: me, p_url: null });
    expect(await setSeriesVideo(db.client, "x", "https://youtu.be/analise")).toEqual({ ok: false, error: "invalid" });
  });
});
