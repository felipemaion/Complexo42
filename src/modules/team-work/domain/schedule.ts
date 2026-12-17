// Cronograma das tarefas de uma missão (proposta de 16/12, ADR 0024 em preparo): início efetivo, quem espera quem,
// prazo em risco e a ordem das linhas. Regras puras de tela; quem decide se a tarefa pode começar é o banco (R15).
import { isOverdue, OPEN_STATUSES, type TaskStatus } from "./my-tasks";

/** Proposta (#717) não entra no cronograma: não tem prazo e o colega nem a vê (ADR 0024 §1). */
type SchedulableStatus = Exclude<TaskStatus, "proposed">;

export type PlannedTask = Readonly<{
  id: string;
  title: string;
  status: SchedulableStatus;
  /** `AAAA-MM-DD`, como todas as datas deste arquivo. */
  dueOn: string;
  /** "Começa em", opcional. */
  startsOn: string | null;
  /** O dia em que a tarefa foi criada, em Brasília. */
  createdOn: string;
  /** As tarefas anteriores: esta só começa quando elas terminarem. */
  dependsOn: readonly string[];
  /** "Requer aprovação da entrega": as seguintes esperam a aprovação, não só a entrega (P1). */
  requiresApproval: boolean;
}>;

export type ProposedTask = Readonly<Omit<PlannedTask, "status" | "dueOn"> & { status: "proposed"; dueOn: string | null }>;

export type ScheduledTask<T extends PlannedTask = PlannedTask> = Readonly<{
  task: T;
  start: string;
  /** Anteriores que ainda seguram esta tarefa (só enquanto ela está em A fazer). */
  waitingOn: string[];
  /** Tarefas que esperam esta. */
  unlocks: string[];
  isOverdue: boolean;
  /** Anteriores que ameaçam o prazo (ver `threatensStart`); a seta delas é a de conflito no Gantt. */
  threatenedBy: string[];
  isAtRisk: boolean;
}>;

/** P1 (ADR 0024): a entrega basta; com "Requer aprovação da entrega", só a aprovação. Espelha `app.team_task_is_finished`. */
const isFinished = (task: PlannedTask): boolean => task.status === "approved" || (task.status === "delivered" && !task.requiresApproval);
const MS_PER_DAY = 86_400_000;

const toUtc = (date: string): number => Date.parse(`${date}T00:00:00Z`);

export function addDays(date: string, days: number): string {
  return new Date(toUtc(date) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to) - toUtc(from)) / MS_PER_DAY);
}

/** A segunda-feira da semana da data. */
export function mondayOf(date: string): string {
  const weekday = new Date(toUtc(date)).getUTCDay(); // 0 = domingo
  return addDays(date, -((weekday + 6) % 7));
}

const isOpen = (status: TaskStatus): boolean => (OPEN_STATUSES as readonly TaskStatus[]).includes(status);
const latest = (dates: readonly string[]): string | null => (dates.length === 0 ? null : dates.reduce((a, b) => (a > b ? a : b)));
const earliest = (a: string, b: string): string => (a < b ? a : b);

function effectiveStart(task: PlannedTask, predecessors: readonly PlannedTask[]): string {
  const lastPredecessorDue = latest(predecessors.map((p) => p.dueOn));
  const start = task.startsOn ?? (lastPredecessorDue === null ? task.createdOn : addDays(lastPredecessorDue, 1));
  return earliest(start, task.dueOn);
}

/**
 * A anterior ameaça o prazo da seguinte (ainda aberta): não terminou e o prazo dela já passou ou cai no início da
 * seguinte, ou depois. "Já passou" vale também para a entregue com a marca que ainda espera aprovação: ela segura a
 * seguinte, embora não conte como atrasada para quem a entregou (A1, `isOverdue`).
 */
function threatensStart(before: PlannedTask, after: PlannedTask, start: string, today: string): boolean {
  return isOpen(after.status) && !isFinished(before) && (before.dueOn < today || before.dueOn >= start);
}

const byStartThenDue = (a: ScheduledTask, b: ScheduledTask): number =>
  a.start.localeCompare(b.start) || a.task.dueOn.localeCompare(b.task.dueOn) || a.task.title.localeCompare(b.task.title, "pt-BR") || a.task.id.localeCompare(b.task.id);

/** Ordem topológica (a anterior vem antes); entre as livres, por início, prazo e título. Um ciclo não perde tarefa. */
function topologicalOrder<T extends PlannedTask>(entries: readonly ScheduledTask<T>[]): ScheduledTask<T>[] {
  const pending = new Map(entries.map((e) => [e.task.id, e]));
  const ordered: ScheduledTask<T>[] = [];
  while (pending.size > 0) {
    const free = [...pending.values()].filter((e) => e.task.dependsOn.every((id) => !pending.has(id)));
    const next = (free.length > 0 ? free : [...pending.values()]).toSorted(byStartThenDue)[0];
    if (!next) break;
    ordered.push(next);
    pending.delete(next.task.id);
  }
  return ordered;
}

/** As tarefas da missão no cronograma, sem as canceladas, na ordem das linhas. */
export function scheduleTasks<T extends PlannedTask>(tasks: readonly (T | ProposedTask)[], today: string): ScheduledTask<T>[] {
  const active = tasks.filter((t): t is T => t.status !== "cancelled" && t.status !== "proposed");
  const activeById = new Map(active.map((t) => [t.id, t]));
  const entries = active.map((task): ScheduledTask<T> => {
    const predecessors = task.dependsOn.flatMap((id) => activeById.get(id) ?? []);
    const start = effectiveStart(task, predecessors);
    const threatenedBy = predecessors.filter((p) => threatensStart(p, task, start, today)).map((p) => p.id);
    return {
      task,
      start,
      waitingOn: task.status === "todo" ? predecessors.filter((p) => !isFinished(p)).map((p) => p.id) : [],
      unlocks: active.filter((other) => other.dependsOn.includes(task.id)).map((other) => other.id),
      isOverdue: isOverdue(task.dueOn, task.status, today),
      threatenedBy,
      isAtRisk: threatenedBy.length > 0,
    };
  });
  const ordered = topologicalOrder(entries);
  const position = new Map(ordered.map((e, index) => [e.task.id, index]));
  const inRowOrder = (ids: readonly string[]) => ids.toSorted((a, b) => (position.get(a) ?? 0) - (position.get(b) ?? 0));
  return ordered.map((e) => ({ ...e, unlocks: inRowOrder(e.unlocks) }));
}

export type AgendaGroup<T extends PlannedTask = PlannedTask> =
  | Readonly<{ kind: "overdue"; items: ScheduledTask<T>[] }>
  | Readonly<{ kind: "week"; from: string; to: string; isCurrent: boolean; items: ScheduledTask<T>[] }>
  | Readonly<{ kind: "done"; items: ScheduledTask<T>[] }>;

const byDueThenStart = (a: ScheduledTask, b: ScheduledTask): number => a.task.dueOn.localeCompare(b.task.dueOn) || a.start.localeCompare(b.start);

/**
 * A linha do tempo do celular: atrasadas, depois uma semana (segunda a domingo) por prazo, e as aprovadas por último.
 * Grupo vazio não aparece.
 */
export function agendaGroups<T extends PlannedTask>(entries: readonly ScheduledTask<T>[], today: string): AgendaGroup<T>[] {
  const overdue = entries.filter((e) => e.isOverdue).toSorted(byDueThenStart);
  const done = entries.filter((e) => e.task.status === "approved").toSorted(byDueThenStart);
  const rest = entries.filter((e) => !e.isOverdue && e.task.status !== "approved").toSorted(byDueThenStart);
  const currentWeek = mondayOf(today);
  const weeks = [...new Set(rest.map((e) => mondayOf(e.task.dueOn)))].map(
    (from): AgendaGroup<T> => ({ kind: "week", from, to: addDays(from, 6), isCurrent: from === currentWeek, items: rest.filter((e) => mondayOf(e.task.dueOn) === from) }),
  );
  const groups: AgendaGroup<T>[] = [{ kind: "overdue", items: overdue }, ...weeks, { kind: "done", items: done }];
  return groups.filter((g) => g.items.length > 0);
}
