// As missões ao lado da agenda de "Minhas tarefas" (#719): o andamento de cada uma. Regra pura de tela (R15).
import type { MissionSummary } from "./mission-view";
import type { OpenMission } from "./missions-overview";
import { isOverdue, type TaskStatus } from "./my-tasks";

export type MissionTask = Readonly<{ missionId: string; status: TaskStatus; dueOn: string }>;
/** `summary` nulo: a leitura das tarefas falhou; a tela não mostra contagem errada. */
export type MissionCard = OpenMission & { teamName: string; summary: MissionSummary | null };

/** Só as missões das equipes da pessoa, por prazo. "Esperando outra" e "sem responsável" ficam para a tela da missão. */
export function missionCards(missions: readonly OpenMission[], tasks: readonly MissionTask[] | null, teamNames: ReadonlyMap<string, string>, today: string): MissionCard[] {
  return missions
    .flatMap((mission) => {
      const teamName = teamNames.get(mission.teamId);
      if (teamName === undefined) return [];
      const own = tasks?.filter((task) => task.missionId === mission.id);
      const summary = own
        ? { total: own.length, approved: own.filter((task) => task.status === "approved").length, overdue: own.filter((task) => isOverdue(task.dueOn, task.status, today)).length, waiting: 0, unassigned: 0 }
        : null;
      return [{ ...mission, teamName, summary }];
    })
    .toSorted((a, b) => a.dueOn.localeCompare(b.dueOn) || a.title.localeCompare(b.title, "pt-BR"));
}
