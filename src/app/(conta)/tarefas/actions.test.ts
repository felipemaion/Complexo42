import { beforeEach, describe, expect, it, vi } from "vitest";

const MISSION = "00000000-0000-4000-8000-0000000000a1";
const PERSON = "00000000-0000-4000-8000-0000000000b1";
const TASK = "00000000-0000-4000-8000-0000000000c1";
const rpc = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(url);
  },
}));
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => ({ rpc }) }));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({}) }));
vi.mock("@/server/log", () => ({ log: { warn: vi.fn() } }));
const { workAction } = await import("./actions");

const send = async (fields: Record<string, string>): Promise<string> => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return workAction(data).then(
    () => "",
    (thrown: Error) => thrown.message,
  );
};
const create = { acao: "create_task", alvo: MISSION, pessoa: PERSON, titulo: "Comprar luvas", descricao: "", prazo: "2027-01-10", vista: "coordeno" };

describe("criar tarefa em Coordeno (#719)", () => {
  beforeEach(() => rpc.mockReset().mockResolvedValue({ data: TASK, error: null }));

  it("a criada abre no painel e volta sem o contador, para aparecer na lista", async () => {
    expect(await send({ ...create, filtro_so: "atrasadas" })).toBe(`/tarefas?ok=create_task&aba=coordeno&tarefa=${TASK}`);
  });

  it("volta com as tarefas que a pessoa já tinha pedido (#847)", async () => {
    expect(await send({ ...create, filtro_ver: "40" })).toBe(`/tarefas?ok=create_task&aba=coordeno&ver=40&tarefa=${TASK}`);
    expect(await send({ ...create, filtro_ver: "40&x=1" })).toBe(`/tarefas?ok=create_task&aba=coordeno&tarefa=${TASK}`);
  });

  it("a recusada volta ao formulário da mesma missão, sem o que foi digitado na URL", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    expect(await send(create)).toBe(`/tarefas?erro=forbidden&aba=coordeno&nova=${MISSION}`);
    expect(await send({ ...create, filtro_so: "atrasadas" })).toBe(`/tarefas?erro=forbidden&aba=coordeno&so=atrasadas&nova=${MISSION}`);
    expect(await send({ ...create, titulo: "" })).toBe(`/tarefas?erro=text&aba=coordeno&nova=${MISSION}`);
  });

  it("fora de Coordeno, nada muda: a tarefa para si volta para Minhas", async () => {
    expect(await send({ ...create, vista: "" })).toBe("/tarefas?ok=create_task");
  });
});
