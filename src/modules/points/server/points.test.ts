import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";
import { adjustPoints, readPersonPoints, readPointsAccess, readPointsByHouse } from "./points";

vi.mock("server-only", () => ({}));

const PERSON = "11111111-1111-4111-8111-111111111111";
const rpc = (result: { data?: unknown; error?: unknown }) => {
  const call = vi.fn(async () => ({ data: result.data ?? null, error: result.error ?? null }));
  return { client: { rpc: call } as unknown as HouseClient, call };
};
const row = (id: number) => ({
  id, points: 20, reason: "course", elective: true, house_key: "casa-a", title: "Curso", adjusts_id: null, adjustment_reason: null,
  can_adjust: false, created_at: "2026-12-22T12:00:00+00:00", remaining: 20,
});

describe("readPersonPoints", () => {
  it("pede uma linha a mais para saber se há página seguinte, e não a mostra", async () => {
    const { client, call } = rpc({ data: [row(9), row(8), row(7)] });
    const page = await readPersonPoints(client, PERSON, null, 2);
    expect(call).toHaveBeenCalledWith("person_points", { p_person: PERSON, p_before: null, p_limit: 3 });
    expect(page?.entries.map((e) => e.id)).toEqual([9, 8]);
    expect(page?.older).toBe(8);
    expect(page?.entries[0]).toEqual({
      id: 9, points: 20, reason: "course", elective: true, house: "casa-a", title: "Curso", adjustmentReason: null, canAdjust: false,
      createdAt: "2026-12-22T12:00:00+00:00", remaining: 20,
    });
  });

  it("última página: sem próxima", async () => {
    await expect(readPersonPoints(rpc({ data: [row(9)] }).client, PERSON, 10, 2)).resolves.toMatchObject({ older: null });
  });

  it("falha ou formato inesperado: nulo, para a tela não dizer que não há pontos", async () => {
    await expect(readPersonPoints(rpc({ error: { code: "XX000" } }).client, PERSON)).resolves.toBeNull();
    await expect(readPersonPoints(rpc({ data: [{ id: 1 }] }).client, PERSON)).resolves.toBeNull();
  });
});

describe("readPointsByHouse e readPointsAccess", () => {
  it("a soma por casa, com a parte optativa", async () => {
    await expect(readPointsByHouse(rpc({ data: [{ house_key: null, points: 5, elective_points: 0 }] }).client, PERSON)).resolves.toEqual([
      { house: null, points: 5, elective: 0 },
    ]);
    await expect(readPointsByHouse(rpc({ error: {} }).client, PERSON)).resolves.toBeNull();
  });

  it("o alcance de quem olha; falha é diferente de não poder", async () => {
    await expect(readPointsAccess(rpc({ data: "partial" }).client, PERSON)).resolves.toBe("partial");
    await expect(readPointsAccess(rpc({ data: null }).client, PERSON)).resolves.toBe("none");
    await expect(readPointsAccess(rpc({ error: { code: "XX000" } }).client, PERSON)).resolves.toBe("failed");
    await expect(readPointsAccess(rpc({ data: "tudo" }).client, PERSON)).resolves.toBe("failed");
  });
});

describe("adjustPoints", () => {
  const input = { person: PERSON, entry: 7, points: 5, reason: "error" } as const;

  it("chama o banco com o lançamento, não com a pessoa", async () => {
    const { client, call } = rpc({});
    await expect(adjustPoints(client, input)).resolves.toEqual({ ok: true });
    expect(call).toHaveBeenCalledWith("adjust_points", { p_entry: 7, p_points: 5, p_reason: "error" });
  });

  it.each([["42501", "forbidden"], ["22023", "invalid"], ["XX000", "failed"]])("%s vira %s", async (code, error) => {
    await expect(adjustPoints(rpc({ error: { code } }).client, input)).resolves.toEqual({ ok: false, error });
  });
});
