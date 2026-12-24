import { describe, expect, it, vi } from "vitest";
import { readNationalSeries, readOwnSeriesUnreviewable } from "./series-national";

vi.mock("server-only", () => ({}));

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const crypto = { encrypt: async (value: string) => value, decrypt: async (value: string) => value.replace("enc:", "") };
const row = { profile_id: A, house_key: "casa-um", unit_name: "Estado", leads: true, level: "d", in_trail: true, delivered: 2, overdue: false, has_video: true, erase_at: "2027-01-10T00:00:00Z" };
const client = (answers: Record<string, { data?: unknown; error?: unknown }>) => {
  const rpc = vi.fn(async (fn: string) => ({ data: null, error: null, ...answers[fn] }));
  return { client: { rpc } as never, rpc };
};

describe("quem não tem líder da casa acima (#823, #828)", () => {
  it("junta o nome, na ordem do banco; fora da primeira série não há trilha", async () => {
    const db = client({
      series_without_house_leader: { data: [row, { ...row, profile_id: B, leads: false, level: "c", in_trail: false, delivered: 0, erase_at: null }] },
      profile_names: { data: [{ id: A, display_name_enc: "enc:Ana Teste" }] },
    });
    expect(await readNationalSeries(db.client, crypto)).toEqual([
      { id: A, name: "Ana Teste", house: "casa-um", unit: "Estado", leads: true, level: "d", pending: { delivered: 2, overdue: false, hasVideo: true, eraseAt: "2027-01-10T00:00:00Z" } },
      { id: B, name: null, house: "casa-um", unit: "Estado", leads: false, level: "c", pending: null },
    ]);
  });

  it("falha de leitura não vira lista vazia", async () => {
    expect(await readNationalSeries(client({ series_without_house_leader: { error: { code: "XX000" } } }).client, crypto)).toBeNull();
    expect(await readNationalSeries(client({ series_without_house_leader: { data: [{ profile_id: "x" }] } }).client, crypto)).toBeNull();
    expect(await readNationalSeries(client({ series_without_house_leader: { data: [] } }).client, crypto)).toEqual([]);
  });

  it("avisa quem ninguém pode conferir; falha de leitura não vira aviso", async () => {
    expect(await readOwnSeriesUnreviewable(client({ my_series_without_reviewer: { data: true } }).client)).toBe(true);
    expect(await readOwnSeriesUnreviewable(client({ my_series_without_reviewer: { data: false } }).client)).toBe(false);
    expect(await readOwnSeriesUnreviewable(client({ my_series_without_reviewer: { data: true, error: { code: "XX000" } } }).client)).toBe(false);
  });
});
