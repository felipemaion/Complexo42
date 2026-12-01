// Fila da participação anterior (#397), ação da coordenação nacional: o guard da tela vale também na ação (R15, a ação é um endpoint).
// Quem não é da nacional é recusado (404) sem chamar o banco; a decisão volta com o motivo curto.
import { beforeEach, describe, expect, it, vi } from "vitest";

const UNIT = "11111111-1111-4111-8111-111111111111";
const client = { rpc: async () => ({ data: null, error: null }) };
const decideAcademy = vi.fn(async (): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true }));
let national = true;
const guard = vi.fn(async (screen: string) => {
  if (!national) throw new Error("NEXT_NOT_FOUND");
  return { client, screen };
});

vi.mock("@/modules/academy", () => ({ decideAcademy }));
vi.mock("@/modules/houses", () => ({ requireCoordinationScreen: guard }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/server/log", () => ({ log: { info: () => {}, warn: () => {}, error: () => {} } }));

const { decideAcademyAction } = await import("./actions");

function form(perfil: string, decisao: string): FormData {
  const data = new FormData();
  data.set("perfil", perfil);
  data.set("decisao", decisao);
  return data;
}

beforeEach(() => {
  national = true;
  guard.mockClear();
  decideAcademy.mockClear();
});

describe("decideAcademyAction", () => {
  it("quem não é da coordenação nacional é recusado, sem chamar o banco", async () => {
    national = false;
    await expect(decideAcademyAction(form(UNIT, "aprovar"))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(guard).toHaveBeenCalledWith("academy");
    expect(decideAcademy).not.toHaveBeenCalled();
  });
  it("a nacional aprova e recusa com o cliente da sessão", async () => {
    await expect(decideAcademyAction(form(UNIT, "aprovar"))).rejects.toThrow("REDIRECT:/coordenacao/participacao?ok=aprovada");
    expect(decideAcademy).toHaveBeenLastCalledWith(client, { profileId: UNIT, approve: true });
    await expect(decideAcademyAction(form(UNIT, "recusar"))).rejects.toThrow("REDIRECT:/coordenacao/participacao?ok=recusada");
    expect(decideAcademy).toHaveBeenLastCalledWith(client, { profileId: UNIT, approve: false });
  });
  it("decisão desconhecida volta com erro, sem chamar o banco", async () => {
    await expect(decideAcademyAction(form(UNIT, "talvez"))).rejects.toThrow("REDIRECT:/coordenacao/participacao?erro=invalid");
    expect(decideAcademy).not.toHaveBeenCalled();
  });
  it("recusa do banco volta com o motivo curto", async () => {
    decideAcademy.mockResolvedValueOnce({ ok: false, error: "not_pending" });
    await expect(decideAcademyAction(form(UNIT, "aprovar"))).rejects.toThrow("REDIRECT:/coordenacao/participacao?erro=not_pending");
  });
});
