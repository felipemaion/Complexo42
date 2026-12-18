// Controles das dependências na tela (ADR 0024 §4). Só conforto (R15): quem liga, desliga e muda a marca é decidido por
// `add_team_task_dependency`, `remove_team_task_dependency` e `set_team_task_requires_approval`, com `app.can_adjust_task`.
import { teamActions, type TaskStatus, type TaskView } from "./my-tasks";

export type LinkableTask = TaskView & { title: string; createdBy: string | null; dependsOn: readonly string[]; requiresApproval: boolean };
export type DependencyControls = { linkOptions: LinkableTask[]; unlinkable: LinkableTask[]; canToggleApproval: boolean };

/** No máximo 10 anteriores por tarefa, como no banco. */
export const MAX_PREDECESSORS = 10;
/** A proposta (#717) não tem prazo e fica fora das ligações, como no banco. */
const NOT_PREDECESSOR: readonly string[] = ["cancelled", "proposed"];
const BEFORE_DELIVERY: readonly TaskStatus[] = ["todo", "doing"];
const none: DependencyControls = { linkOptions: [], unlinkable: [], canToggleApproval: false };

/** As tarefas que esperam `id`, direta ou indiretamente: ligá-las como anteriores fecharia um ciclo. */
function waitingOnIt(id: string, tasks: readonly LinkableTask[]): Set<string> {
  const found = new Set<string>();
  const queue = [id];
  for (let current = queue.pop(); current !== undefined; current = queue.pop()) {
    for (const t of tasks) {
      if (t.dependsOn.includes(current) && !found.has(t.id)) {
        found.add(t.id);
        queue.push(t.id);
      }
    }
  }
  return found;
}

/** O que esta pessoa pode fazer com as dependências de `task`: quem muda o prazo (o mesmo `can_adjust_task`) nas duas pontas. */
export function dependencyControls(task: LinkableTask, missionTasks: readonly LinkableTask[], me: string, canRun: boolean, missionOpen: boolean): DependencyControls {
  const canAdjust = (t: LinkableTask) => teamActions(t, me, canRun).includes("due") || (t.status === "approved" && canRun);
  if (!missionOpen || !teamActions(task, me, canRun).includes("due")) return none;
  const others = missionTasks.filter((t) => t.id !== task.id && canAdjust(t));
  const room = task.status === "todo" && task.dependsOn.length < MAX_PREDECESSORS;
  return {
    linkOptions: room ? others.filter((t) => !NOT_PREDECESSOR.includes(t.status) && !task.dependsOn.includes(t.id) && !waitingOnIt(task.id, missionTasks).has(t.id)) : [],
    unlinkable: others.filter((t) => task.dependsOn.includes(t.id)),
    canToggleApproval: BEFORE_DELIVERY.includes(task.status),
  };
}
