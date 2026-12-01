// Fila da participação anterior (#397), ação da coordenação nacional: o guard da tela vale também na ação (R15, a ação é um endpoint).
// Quem não é da nacional é recusado (404) sem chamar o banco; a decisão volta com o motivo curto.
import { beforeEach, describe, expect, it, vi } from "vitest";

const UNIT = "11111111-1111-4111-8111-111111111111";
const client = { rpc: async () => ({ data: null, error: null }) };
const decideAcademyYear = vi.fn(async (): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true }));
let national = true;
const guard = vi.fn(async (screen: string) => {
  if (!national) throw new Error("NEXT_NOT_FOUND");
  return { client, screen };
});

vi.mock("@/modules/academy", () => ({ decideAcademyYear }));
vi.mock("@/server/crypto", () => ({ encryptField: async (v: string) => v, decryptField: async (v: string) => v, academyYearBlindIndex: async () => "h" }));
vi.mock("@/modules/houses", () => ({ requireCoordinationScreen: guard }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/server/log", () => ({ log: { info: () => {}, warn: () => {}, error: () => {} } }));

const { decideAcademyAction } = await import("./actions");

function form(perfil: string, decisao: string, ano = "2021"): FormData {
  const data = new FormData();
  data.set("perfil", perfil);
  data.set("ano", ano);
  data.set("decisao", decisao);
  return data;
}

beforeEach(() => {
  national = true;
  guard.mockClear();
  decideAcademyYear.mockClear();
});

describe("decideAcademyAction", () => {
  it("quem não é da coordenação nacional é recusado, sem chamar o banco", async () => {
    national = false;
    await expect(decideAcademyAction(form(UNIT, "aprovar"))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(guard).toHaveBeenCalledWith("academy");
    expect(decideAcademyYear).not.toHaveBeenCalled();
  });
  it("a nacional aprova e recusa com o cliente da sessão", async () => {
    await expect(decideAcademyAction(form(UNIT, "aprovar"))).rejects.toThrow("REDIRECT:/coordenacao/participacao?ok=aprovada");
    expect(decideAcademyYear).toHaveBeenLastCalledWith(client, { profileId: UNIT, year: 2021, approve: true }, expect.anything());
    await expect(decideAcademyAction(form(UNIT, "recusar"))).rejects.toThrow("REDIRECT:/coordenacao/participacao?ok=recusada");
    expect(decideAcademyYear).toHaveBeenLastCalledWith(client, { profileId: UNIT, year: 2021, approve: false }, expect.anything());
  });
  it("a decisão é por ano: o ano do formulário vai junto", async () => {
    await expect(decideAcademyAction(form(UNIT, "aprovar", "2023"))).rejects.toThrow("REDIRECT:/coordenacao/participacao?ok=aprovada");
    expect(decideAcademyYear).toHaveBeenLastCalledWith(client, { profileId: UNIT, year: 2023, approve: true }, expect.anything());
  });
  it("decisão desconhecida ou ano que não é número volta com erro, sem chamar o banco", async () => {
    await expect(decideAcademyAction(form(UNIT, "aprovar", "abc"))).rejects.toThrow("REDIRECT:/coordenacao/participacao?erro=invalid");
    await expect(decideAcademyAction(form(UNIT, "talvez"))).rejects.toThrow("REDIRECT:/coordenacao/participacao?erro=invalid");
    expect(decideAcademyYear).not.toHaveBeenCalled();
  });
  it("recusa do banco volta com o motivo curto", async () => {
    decideAcademyYear.mockResolvedValueOnce({ ok: false, error: "not_pending" });
    await expect(decideAcademyAction(form(UNIT, "aprovar"))).rejects.toThrow("REDIRECT:/coordenacao/participacao?erro=not_pending");
  });
});
