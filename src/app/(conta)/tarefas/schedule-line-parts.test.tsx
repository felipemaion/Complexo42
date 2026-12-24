import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scheduleTasks, type Mission, type TeamTask, type TeamWork } from "@/modules/team-work";

vi.mock("server-only", () => ({}));
vi.mock("./actions", () => ({ workAction: async () => {}, keptWorkAction: async () => ({ error: "failed" }) }));
const { MissionLine } = await import("./schedule-line-parts");

const today = "2026-12-16";
const task = (id: string, over: Partial<TeamTask> = {}) =>
  ({ id, title: `Tarefa ${id}`, status: "todo", dueOn: "2026-12-30", startsOn: null, createdOn: "2026-12-01", dependsOn: [], requiresApproval: false, assigneeId: "eu", items: [], ...over }) as unknown as TeamTask;
const html = (tasks: TeamTask[]) => {
  const mission = { id: "m", status: "open", dueOn: "2027-01-10", tasks } as unknown as Mission;
  const team = { id: "e", canRun: false } as unknown as TeamWork;
  return renderToStaticMarkup(<MissionLine entries={scheduleTasks(tasks, today)} mission={mission} team={team} me="eu" today={today} nameOf={() => "Ana"} />);
};

describe("linha do tempo do cronograma", () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date(`${today}T12:00:00Z`) }));
  afterEach(() => vi.useRealTimers());

  it("avisa do risco com o motivo mesmo sem nada atrasado: a anterior vence depois do início da seguinte", () => {
    const page = html([task("A", { dueOn: "2026-12-28" }), task("B", { startsOn: "2026-12-22", dependsOn: ["A"] })]);
    expect(page).toContain("Em risco");
    expect(page).toContain("Só começa depois de: Tarefa A (vence em 28/12)");
    // A espera já traz o motivo: não se repete na marca.
    expect(page).not.toContain("Pode atrasar");
    expect(page).not.toContain("atrasada há");
  });

  it("sem conflito, não fala em risco, e quem espera diz qual uma vez só", () => {
    const page = html([task("A", { dueOn: "2026-12-20" }), task("B", { startsOn: "2026-12-22", dependsOn: ["A"] })]);
    expect(page).not.toContain("Em risco");
    expect(page.split("Só começa depois de: Tarefa A")).toHaveLength(2);
    expect(page).not.toContain("Espera outra tarefa");
  });

  it("começada, já não espera ninguém: a marca de risco traz o motivo", () => {
    const page = html([task("A", { dueOn: "2026-12-28" }), task("B", { status: "doing", startsOn: "2026-12-22", dependsOn: ["A"] })]);
    expect(page).toContain("Pode atrasar: Tarefa A só vence em 28/12/2026.");
    expect(page).not.toContain("Só começa depois de");
  });

  it("recolhe as aprovadas de antes de hoje", () => {
    const page = html([task("A", { status: "approved", dueOn: "2026-12-10" }), task("B", { status: "approved", dueOn: "2026-12-11" })]);
    expect(page).toMatch(/<details[^>]*><summary[^>]*>2 aprovadas antes de hoje/);
  });

  it("só a tarefa que pede ação logo tem o botão em destaque", () => {
    expect(html([task("A", { dueOn: "2026-12-14" })])).toMatch(/<button[^>]*bg-primary/);
    expect(html([task("A")])).not.toMatch(/<button[^>]*bg-primary/);
  });

  it("avisa da tarefa que passa o prazo da missão", () => expect(html([task("A", { dueOn: "2027-01-12" })])).toContain("passa o prazo da missão"));
});
