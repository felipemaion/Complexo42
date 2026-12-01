// Participação anterior no programa (#397), ação da pessoa: só composição. Sessão (JWT), formulário conferido, e o
// servidor decide (o banco recusa conta suspensa). Entrada fora da regra nem chega ao banco.
import { beforeEach, describe, expect, it, vi } from "vitest";

const houseClient = { rpc: async () => ({ data: null, error: null }) };
const saveOwnAcademy = vi.fn(async (): Promise<{ ok: true; changed: boolean } | { ok: false; error: string }> => ({ ok: true, changed: true }));

vi.mock("@/modules/academy", async () => {
  const { parseAcademyForm } = await import("@/modules/academy/domain/years");
  return { parseAcademyForm, saveOwnAcademy };
});
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => houseClient }));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u1" }, client: {} }) }));
vi.mock("@/server/crypto", () => ({ encryptField: async (v: string) => v, decryptField: async (v: string) => v, academyYearBlindIndex: async () => "h" }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/server/log", () => ({ log: { info: () => {}, warn: () => {}, error: () => {} } }));

const { saveAcademyAction } = await import("./actions");

function form(participou: string | null, anos: string[] = []): FormData {
  const data = new FormData();
  if (participou !== null) data.set("participou", participou);
  for (const ano of anos) data.append("anos", ano);
  return data;
}

beforeEach(() => saveOwnAcademy.mockClear());

describe("saveAcademyAction", () => {
  it('"sim" com anos válidos grava com o cliente da sessão e volta com o aviso', async () => {
    await expect(saveAcademyAction(form("sim", ["2021", "2023"]))).rejects.toThrow("REDIRECT:/perfil/participacao?salvo=1");
    expect(saveOwnAcademy).toHaveBeenCalledWith(houseClient, "u1", [2021, 2023], expect.anything());
  });
  it('"não" limpa', async () => {
    await expect(saveAcademyAction(form("nao"))).rejects.toThrow("REDIRECT:/perfil/participacao?salvo=1");
    expect(saveOwnAcademy).toHaveBeenCalledWith(houseClient, "u1", null, expect.anything());
  });
  it("formulário fora da regra volta com erro, sem chamar o servidor", async () => {
    await expect(saveAcademyAction(form("sim", []))).rejects.toThrow("REDIRECT:/perfil/participacao?erro=invalid");
    await expect(saveAcademyAction(form(null))).rejects.toThrow("REDIRECT:/perfil/participacao?erro=invalid");
    await expect(saveAcademyAction(form("sim", ["1999"]))).rejects.toThrow("REDIRECT:/perfil/participacao?erro=invalid");
    expect(saveOwnAcademy).not.toHaveBeenCalled();
  });
  it("recusa do servidor volta com o motivo curto", async () => {
    saveOwnAcademy.mockResolvedValueOnce({ ok: false, error: "forbidden" });
    await expect(saveAcademyAction(form("sim", ["2021"]))).rejects.toThrow("REDIRECT:/perfil/participacao?erro=forbidden");
  });
});
