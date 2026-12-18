// Resumo e filtros da missão (ADR 0024 §5). Regras puras de tela: os filtros vêm da URL (GET, sem JavaScript) e só
// aceitam valores conhecidos; o resto cai no padrão. Quem vê cada tarefa continua sendo a RLS.
import { z } from "zod";
import type { PlannedTask, ScheduledTask } from "./schedule";

/** Na URL, em português; no código, em inglês. */
const situationParam = { abertas: "open", atrasadas: "overdue", esperando: "waiting", todas: "all" } as const;
const personParam = { minhas: "mine", ninguem: "none", todas: "all" } as const;
export type SituationFilter = (typeof situationParam)[keyof typeof situationParam];
export type PersonFilter = (typeof personParam)[keyof typeof personParam] | string;
export type MissionFilter = Readonly<{ person: PersonFilter; situation: SituationFilter }>;
export const situationFilters = ["all", "open", "overdue", "waiting"] as const satisfies readonly SituationFilter[];

const pick = <M extends Record<string, string>>(map: M, value: unknown): M[keyof M] | null =>
  typeof value === "string" && Object.hasOwn(map, value) ? (map[value as keyof M] as M[keyof M]) : null;

export function parseMissionFilter(query: Readonly<{ pessoa?: unknown; situacao?: unknown; minhas?: unknown }>): MissionFilter {
  const id = z.guid().safeParse(query.pessoa);
  const person = pick(personParam, query.pessoa) ?? (id.success ? id.data.toLowerCase() : query.minhas === "1" ? "mine" : "all");
  return { person, situation: pick(situationParam, query.situacao) ?? "all" };
}

const keyOf = (map: Record<string, string>, value: string): string | undefined => Object.entries(map).find(([, v]) => v === value)?.[0];

/** Os valores dos campos `pessoa` e `situacao`, como vão na URL ("todas" é o padrão). */
export function filterValues(filter: MissionFilter): Readonly<{ pessoa: string; situacao: string }> {
  return { pessoa: keyOf(personParam, filter.person) ?? filter.person, situacao: keyOf(situationParam, filter.situation) ?? "todas" };
}

/** A parte da URL com os filtros que não são o padrão (sem `?`). */
export function filterQuery(filter: MissionFilter): string {
  const values = filterValues(filter);
  const param = new URLSearchParams();
  if (values.pessoa !== "todas") param.set("pessoa", values.pessoa);
  if (values.situacao !== "todas") param.set("situacao", values.situacao);
  return param.toString();
}

type Assignable = PlannedTask & { assigneeId: string | null };
const OPEN = new Set(["todo", "doing", "delivered"]);

export function filterEntries<T extends Assignable>(entries: readonly ScheduledTask<T>[], filter: MissionFilter, me: string): ScheduledTask<T>[] {
  return entries.filter(({ task, isOverdue, waitingOn }) => {
    const who = filter.person === "all" || (filter.person === "mine" ? task.assigneeId === me : filter.person === "none" ? task.assigneeId === null : task.assigneeId === filter.person);
    const what = filter.situation === "all" || (filter.situation === "open" ? OPEN.has(task.status) : filter.situation === "overdue" ? isOverdue : waitingOn.length > 0);
    return who && what;
  });
}

export type MissionSummary = Readonly<{ total: number; approved: number; overdue: number; waiting: number; unassigned: number }>;

/** "N de M aprovadas", atrasadas, esperando outra e sem responsável. Sem contagem por pessoa (ADR 0006 §6). */
export function missionSummary<T extends Assignable>(entries: readonly ScheduledTask<T>[]): MissionSummary {
  return {
    total: entries.length,
    approved: entries.filter((e) => e.task.status === "approved").length,
    overdue: entries.filter((e) => e.isOverdue).length,
    waiting: entries.filter((e) => e.waitingOn.length > 0).length,
    unassigned: entries.filter((e) => e.task.assigneeId === null && e.task.status !== "approved").length,
  };
}
