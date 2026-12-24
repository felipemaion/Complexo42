// Série e trilha dos líderes, pela Nacional (#823): as ações só compõem; o banco decide, e a volta é para as telas da Nacional.
import { beforeEach, describe, expect, it, vi } from "vitest";

const PERSON = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const state = vi.hoisted(() => ({ error: null as unknown, calls: [] as unknown[], logged: [] as unknown[] }));

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u" }, client: {} }) }));
vi.mock("@/modules/houses", async (original) => ({
  ...(await original<typeof import("@/modules/houses")>()),
  sessionHouseClient: async () => ({ rpc: async (fn: string, args: unknown) => (state.calls.push([fn, args]), { data: null, error: state.error }) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ notFound: () => {}, redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));
vi.mock("@/server/log", () => ({ log: { info: () => {}, warn: (...a: unknown[]) => state.logged.push(a), error: () => {} } }));

const { reviewLeaderItemAction, setLeaderSeriesAction, setLeaderVideoAction } = await import("./actions");
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const LIST = "/coordenacao/series";

beforeEach(() => Object.assign(state, { error: null, calls: [], logged: [] }));

describe("ações da Nacional sobre os líderes", () => {
  it("muda a série e volta à lista", async () => {
    await expect(setLeaderSeriesAction(form({ pessoa: PERSON, mudanca: "c|trail_done" }))).rejects.toThrow(`redirect:${LIST}?serie=1`);
    expect(state.calls).toEqual([["set_series", { p_person: PERSON, p_level: "c", p_reason: "trail_done" }]]);
  });

  it("informa o vídeo, confirma e devolve, e volta à página da pessoa", async () => {
    await expect(setLeaderVideoAction(form({ pessoa: PERSON, video: "https://youtu.be/a" }))).rejects.toThrow(`redirect:${LIST}/${PERSON}?ok=video`);
    await expect(reviewLeaderItemAction(form({ pessoa: PERSON, item: "columns" }))).rejects.toThrow(`redirect:${LIST}/${PERSON}?ok=1`);
    await expect(reviewLeaderItemAction(form({ pessoa: PERSON, item: "columns", motivo: "incomplete" }))).rejects.toThrow(`redirect:${LIST}/${PERSON}?ok=1`);
    expect(state.calls).toEqual([
      ["set_series_video", { p_person: PERSON, p_url: "https://youtu.be/a" }],
      ["review_series_item", { p_person: PERSON, p_item: "columns", p_reason: null }],
      ["review_series_item", { p_person: PERSON, p_item: "columns", p_reason: "incomplete" }],
    ]);
  });

  it("recusa do banco volta com o erro, sem o id da pessoa no log", async () => {
    state.error = { code: "42501" };
    await expect(setLeaderSeriesAction(form({ pessoa: PERSON, mudanca: "c|trail_done" }))).rejects.toThrow(`redirect:${LIST}?erro_serie=forbidden`);
    await expect(reviewLeaderItemAction(form({ pessoa: PERSON, item: "columns" }))).rejects.toThrow(`redirect:${LIST}/${PERSON}?erro=forbidden`);
    await expect(setLeaderVideoAction(form({ pessoa: PERSON, video: "" }))).rejects.toThrow(`redirect:${LIST}/${PERSON}?erro=forbidden`);
    expect(state.logged).toHaveLength(3);
    expect(JSON.stringify(state.logged)).not.toContain(PERSON);
  });

  it("pessoa inválida nem chega ao banco", async () => {
    for (const action of [setLeaderSeriesAction, reviewLeaderItemAction, setLeaderVideoAction]) {
      await expect(action(form({ pessoa: "x" }))).rejects.toThrow(/redirect:\/coordenacao\/series$/);
    }
    expect(state.calls).toEqual([]);
  });
});
