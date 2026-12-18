import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";
import { readActivityQueue, readHouseCourses, readMyActivities, runActivityCall, readTeamMemberActivities } from "./activities";

vi.mock("server-only", () => ({}));

const rpc = (result: { data?: unknown; error?: unknown }) => {
  const call = vi.fn(async () => ({ data: result.data ?? null, error: result.error ?? null }));
  return { client: { rpc: call } as unknown as HouseClient, call };
};

describe("readMyActivities", () => {
  it("traduz a linha do banco", async () => {
    const row = { id: "a", title: "Ler", description: null, due_on: "2026-12-20", status: "open", origin: "national", individual: false, response_status: null, course: true, required: false };
    await expect(readMyActivities(rpc({ data: [row] }).client)).resolves.toEqual([
      { id: "a", title: "Ler", description: null, dueOn: "2026-12-20", status: "open", origin: "national", individual: false, response: null, course: true, required: false },
    ]);
  });

  it("erro ou formato inesperado: nulo, para a tela avisar a falha em vez de dizer que não há nada", async () => {
    await expect(readMyActivities(rpc({ error: { code: "XX000" } }).client)).resolves.toBeNull();
    await expect(readMyActivities(rpc({ data: [{ id: 1 }] }).client)).resolves.toBeNull();
  });
});

describe("readHouseCourses (#740)", () => {
  it("traduz a linha do banco, com o link que já veio na janela", async () => {
    const row = {
      id: "a", unit_id: "u", unit_name: "reg", house_key: "casa-a", title: "Gestão de crise", description: null, due_on: "2027-01-20",
      status: "open", format: "online", audience: "unit", url: null, place: null, starts_at: "2027-01-10T22:00:00+00:00",
      ends_at: "2027-01-11T00:00:00+00:00", required: false, response_status: "delivered", can_edit: false,
    };
    const { client, call } = rpc({ data: [row] });
    await expect(readHouseCourses(client)).resolves.toEqual([
      {
        id: "a", unitId: "u", unitName: "reg", house: "casa-a", title: "Gestão de crise", description: null, dueOn: "2027-01-20", status: "open",
        format: "online", audience: "unit", url: null, place: null, startsAt: "2027-01-10T22:00:00+00:00", endsAt: "2027-01-11T00:00:00+00:00",
        required: false, response: "delivered", canEdit: false,
      },
    ]);
    expect(call).toHaveBeenCalledWith("house_courses", {});
  });

  it("erro ou tipo desconhecido: nulo", async () => {
    await expect(readHouseCourses(rpc({ error: { code: "XX000" } }).client)).resolves.toBeNull();
    await expect(readHouseCourses(rpc({ data: [{ id: "a", format: "webinar" }] }).client)).resolves.toBeNull();
  });
});

describe("readTeamMemberActivities (#704)", () => {
  const row = { profile_id: "p", activity_id: "a", title: "Ler", due_on: "2026-12-20", origin: "house", house_key: "casa-a", response_status: null, required: false };

  it("pede a equipe e traduz a linha", async () => {
    const { client, call } = rpc({ data: [row] });
    await expect(readTeamMemberActivities(client, "t")).resolves.toEqual([
      { personId: "p", activityId: "a", title: "Ler", dueOn: "2026-12-20", origin: "house", house: "casa-a", response: null, required: false },
    ]);
    expect(call).toHaveBeenCalledWith("team_member_activities", { p_team: "t" });
  });

  it("falha: nulo", async () => {
    await expect(readTeamMemberActivities(rpc({ error: { code: "XX000" } }).client, "t")).resolves.toBeNull();
  });
});

describe("readActivityQueue", () => {
  const row = { profile_id: "p", display_name_enc: "cifrado", status: "delivered", refusal_reason: null, delivered_at: "2026-12-12T10:00:00+00:00", approved_at: null, can_approve: true, can_return: false };

  it("decifra o nome de cada pessoa com o id dela", async () => {
    const decrypt = vi.fn(async () => "Ana");
    await expect(readActivityQueue(rpc({ data: [row] }).client, "a", decrypt)).resolves.toMatchObject([{ personId: "p", name: "Ana", canApprove: true, canReturn: false }]);
    expect(decrypt).toHaveBeenCalledWith("cifrado", { table: "profiles", column: "display_name_enc", rowId: "p" });
  });

  it("nome que não decifra vira nulo, sem derrubar a fila", async () => {
    const decrypt = vi.fn(async () => Promise.reject(new Error("chave")));
    await expect(readActivityQueue(rpc({ data: [row] }).client, "a", decrypt)).resolves.toMatchObject([{ name: null }]);
  });
});

describe("runActivityCall", () => {
  const call = { action: "start" as const, rpc: "start_activity", args: { p_activity: "a" } };

  it.each([
    [null, { ok: true }],
    [{ code: "42501" }, { ok: false, error: "forbidden" }],
    [{ code: "22023" }, { ok: false, error: "invalid" }],
    [{ code: "XX000" }, { ok: false, error: "failed" }],
  ])("%o → %o", async (error, result) => {
    const { client, call: spy } = rpc({ error });
    await expect(runActivityCall(client, call)).resolves.toEqual(result);
    expect(spy).toHaveBeenCalledWith("start_activity", { p_activity: "a" });
  });
});
