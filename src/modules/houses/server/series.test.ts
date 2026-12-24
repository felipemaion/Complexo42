import { describe, expect, it, vi } from "vitest";
import { readHouseSeries, readMySeries, setSeries } from "./series";

const person = "11111111-1111-4111-8111-111111111111";
const unit = "22222222-2222-4222-8222-222222222222";
const client = (result: { data?: unknown; error?: unknown }) => {
  const rpc = vi.fn().mockResolvedValue({ data: null, error: null, ...result });
  return { client: { rpc } as never, rpc };
};

describe("séries no servidor", () => {
  it("a própria série: a linha, ou nulo sem casa com séries e em erro", async () => {
    expect(await readMySeries(client({ data: [{ level: "d" }] }).client)).toBe("d");
    expect(await readMySeries(client({ data: [] }).client)).toBeNull();
    expect(await readMySeries(client({ error: { code: "XX000" } }).client)).toBeNull();
  });

  it("as séries dos membros, por pessoa; erro vira mapa vazio", async () => {
    const ok = client({ data: [{ profile_id: person, level: "c", can_change: true }] });
    expect(await readHouseSeries(ok.client, "casa-um", unit)).toEqual(new Map([[person, { level: "c", canChange: true }]]));
    expect(ok.rpc).toHaveBeenCalledWith("house_series_in", { p_house: "casa-um", p_unit: unit });
    expect(await readHouseSeries(client({ error: { code: "XX000" } }).client, "casa-um", unit)).toEqual(new Map());
    expect(await readHouseSeries(ok.client, "casa-um", "não é id")).toEqual(new Map());
  });

  it("muda a série pela função do banco", async () => {
    const ok = client({});
    expect(await setSeries(ok.client, person, "c|trail_done")).toEqual({ ok: true });
    expect(ok.rpc).toHaveBeenCalledWith("set_series", { p_person: person, p_level: "c", p_reason: "trail_done" });
  });

  it("entrada inválida não chega ao banco", async () => {
    const spy = client({});
    expect(await setSeries(spy.client, "x", "c|trail_done")).toEqual({ ok: false, error: "invalid" });
    expect(await setSeries(spy.client, person, "nada")).toEqual({ ok: false, error: "invalid" });
    expect(spy.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["42501", "forbidden"],
    ["C8101", "cycle"],
    ["22023", "invalid"],
    ["XX000", "failed"],
  ])("recusa %s do banco vira %s", async (code, error) => {
    expect(await setSeries(client({ error: { code } }).client, person, "c|trail_done")).toEqual({ ok: false, error });
  });
});
