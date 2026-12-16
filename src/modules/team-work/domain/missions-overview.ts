// Missões abertas entre as equipes que a pessoa coordena (#678), a partir do que a RLS já entregou.
import type { TaskStatus } from "./my-tasks";
import type { CoordinatedTeam } from "./overview";

export type OpenMission = { id: string; title: string; teamId: string; dueOn: string };
export type MissionRow = OpenMission & { teamName: string; parentName: string | null; tasks: number; toApprove: number };

/** Primeiro as com entrega esperando aprovação (a própria pessoa não aprova a sua), depois pelo prazo. */
export function missionsAcrossTeams(
  teams: readonly CoordinatedTeam[],
  missions: readonly OpenMission[],
  tasks: readonly { missionId: string; status: TaskStatus; assigneeId: string | null }[],
  userId: string,
): MissionRow[] {
  const byId = new Map(teams.map((team) => [team.id, team]));
  return missions
    .flatMap((mission) => {
      const team = byId.get(mission.teamId);
      if (!team) return [];
      const open = tasks.filter((task) => task.missionId === mission.id);
      const toApprove = open.filter((task) => task.status === "delivered" && task.assigneeId !== userId).length;
      return [{ ...mission, teamName: team.name, parentName: team.parentName, tasks: open.length, toApprove }];
    })
    .sort((a, b) => b.toApprove - a.toApprove || a.dueOn.localeCompare(b.dueOn) || a.title.localeCompare(b.title, "pt-BR"));
}
