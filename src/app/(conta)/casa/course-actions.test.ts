// "Marcar como feito" no curso (#740): começar e entregar, as funções da atividade. O estado oculto do formulário pode
// estar velho (outra aba): se "começar" falha porque já começou, a ação segue para "entregar".
import { beforeEach, describe, expect, it, vi } from "vitest";

const COURSE = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const calls: string[] = [];
let answers: Record<string, { code: string } | null> = {};

const client = { rpc: async (fn: string) => (calls.push(fn), { data: null, error: answers[fn] ?? null }) };

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u" }, client: {} }) }));
vi.mock("@/modules/houses", async (original) => ({
  ...(await original<typeof import("@/modules/houses")>()),
  sessionHouseClient: async () => client,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock("@/server/log", () => ({ log: { info: () => {}, warn: () => {}, error: () => {} } }));

const { courseAction } = await import("./course-actions");

function done(state: string): FormData {
  const data = new FormData();
  data.set("acao", "course_done");
  data.set("curso", COURSE);
  data.set("estado", state);
  return data;
}

beforeEach(() => {
  calls.length = 0;
  answers = {};
});

describe("courseAction: marcar como feito", () => {
  it("a fazer: começa e entrega", async () => {
    await expect(courseAction(done("todo"))).rejects.toThrow("redirect:/casa?curso_ok=course_done#cursos");
    expect(calls).toEqual(["start_activity", "deliver_activity"]);
  });

  it("estado velho (já começou em outra aba): o começar falha e a entrega segue", async () => {
    answers = { start_activity: { code: "22023" } };
    await expect(courseAction(done("todo"))).rejects.toThrow("redirect:/casa?curso_ok=course_done#cursos");
    expect(calls).toEqual(["start_activity", "deliver_activity"]);
  });

  it("antes do início: o começar e a entrega falham, e a pessoa vê o erro", async () => {
    answers = { start_activity: { code: "22023" }, deliver_activity: { code: "22023" } };
    await expect(courseAction(done("todo"))).rejects.toThrow("redirect:/casa?curso_erro=invalid#cursos");
  });

  it("sem permissão: para no começar", async () => {
    answers = { start_activity: { code: "42501" } };
    await expect(courseAction(done("todo"))).rejects.toThrow("redirect:/casa?curso_erro=forbidden#cursos");
    expect(calls).toEqual(["start_activity"]);
  });

  it("já começado: só entrega", async () => {
    await expect(courseAction(done("doing"))).rejects.toThrow("redirect:/casa?curso_ok=course_done#cursos");
    expect(calls).toEqual(["deliver_activity"]);
  });
});
