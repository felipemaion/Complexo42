// Server actions da tela dos ciclos (#607): o guard da tela vale também nas ações (R15, cada ação é um endpoint).
// Quem não é a coordenação nacional é recusado (404) sem chamar o banco; formulário inválido não chega ao banco;
// a recusa do banco vira o código curto no endereço.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ID = "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b";
const client = { rpc: async () => ({ data: null, error: null }) };
type Result = { ok: true } | { ok: false; error: string };
const ok = async (): Promise<Result> => ({ ok: true });
const calls = {
  createCycle: vi.fn(ok),
  startCycle: vi.fn(ok),
  closeCycle: vi.fn(ok),
  reopenCycle: vi.fn(ok),
  setCycleDates: vi.fn(ok),
  setCycleWindow: vi.fn(ok),
};
let national = true;
const guard = vi.fn(async (screen: string) => {
  if (!national) throw new Error("NEXT_NOT_FOUND");
  return { client, screen };
});

vi.mock("@/modules/houses", () => ({ requireCoordinationScreen: guard }));
vi.mock("@/modules/cycles", async () => ({ ...(await vi.importActual<object>("@/modules/cycles/domain/cycles")), ...calls }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/server/log", () => ({ log: { info: () => {}, warn: () => {}, error: () => {} } }));

const actions = await import("./actions");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

beforeEach(() => {
  national = true;
  guard.mockClear();
  for (const fn of Object.values(calls)) {
    fn.mockClear();
    fn.mockImplementation(ok);
  }
});

describe("ações dos ciclos", () => {
  it("quem não é a nacional recebe 404 sem chamar o banco", async () => {
    national = false;
    await expect(actions.createCycleAction(form({}))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(actions.startCycleAction(form({ ciclo: ID }))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(actions.setWindowAction(form({ janela: "swap", modo: "open" }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(guard).toHaveBeenCalledWith("window");
    for (const fn of Object.values(calls)) expect(fn).not.toHaveBeenCalled();
  });

  it("cada ação chama o banco e volta com a confirmação", async () => {
    await expect(actions.createCycleAction(form({ inicio: "2027-02-01", fim: "" }))).rejects.toThrow("REDIRECT:/coordenacao/ciclos?ok=created");
    expect(calls.createCycle).toHaveBeenLastCalledWith(client, { start: "2027-02-01", end: null });
    await expect(actions.startCycleAction(form({ ciclo: ID }))).rejects.toThrow("REDIRECT:/coordenacao/ciclos?ok=started");
    expect(calls.startCycle).toHaveBeenLastCalledWith(client, ID);
    await expect(actions.closeCycleAction(form({ ciclo: ID }))).rejects.toThrow("REDIRECT:/coordenacao/ciclos?ok=closed");
    await expect(actions.reopenCycleAction(form({ ciclo: ID }))).rejects.toThrow("REDIRECT:/coordenacao/ciclos?ok=reopened");
    await expect(actions.saveDatesAction(form({ ciclo: ID, inicio: "", fim: "" }))).rejects.toThrow("REDIRECT:/coordenacao/ciclos?ok=dates");
    expect(calls.setCycleDates).toHaveBeenLastCalledWith(client, ID, { start: null, end: null });
    await expect(actions.setWindowAction(form({ janela: "registration", modo: "auto" }))).rejects.toThrow("REDIRECT:/coordenacao/ciclos?ok=window");
    expect(calls.setCycleWindow).toHaveBeenLastCalledWith(client, { kind: "registration", mode: "auto" });
  });

  it("formulário inválido não chega ao banco", async () => {
    await expect(actions.createCycleAction(form({ inicio: "2027-02-01", fim: "2027-01-01" }))).rejects.toThrow("REDIRECT:/coordenacao/ciclos?erro=invalid");
    await expect(actions.startCycleAction(form({ ciclo: "1" }))).rejects.toThrow("REDIRECT:/coordenacao/ciclos?erro=invalid");
    await expect(actions.saveDatesAction(form({ ciclo: ID, inicio: "2027-02-30" }))).rejects.toThrow("REDIRECT:/coordenacao/ciclos?erro=invalid");
    await expect(actions.setWindowAction(form({ janela: "swap", modo: "talvez" }))).rejects.toThrow("REDIRECT:/coordenacao/ciclos?erro=invalid");
    for (const fn of Object.values(calls)) expect(fn).not.toHaveBeenCalled();
  });

  it("a recusa do banco vira o código curto", async () => {
    calls.startCycle.mockImplementation(async () => ({ ok: false, error: "running_exists" }));
    await expect(actions.startCycleAction(form({ ciclo: ID }))).rejects.toThrow("REDIRECT:/coordenacao/ciclos?erro=running_exists");
  });
});
