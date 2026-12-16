// "Que eu coordeno" (#673): o resumo de cada equipe a partir do que a RLS já entregou à pessoa.
import type { TaskStatus } from "./my-tasks";

export type CoordinatedTeam = { id: string; name: string; parentName: string | null };
export type TeamOverview = CoordinatedTeam & { missions: number; tasks: number; toApprove: number };

/** Uma linha por equipe: primeiro as que têm entrega esperando aprovação (a própria pessoa não aprova a sua), depois por nome. */
export function coordinationOverview(
  teams: readonly CoordinatedTeam[],
  missions: readonly { teamId: string }[],
  tasks: readonly { teamId: string; status: TaskStatus; assigneeId: string | null }[],
  userId: string,
): TeamOverview[] {
  return [...new Map(teams.map((team) => [team.id, team])).values()]
    .map((team) => {
      const open = tasks.filter((task) => task.teamId === team.id);
      return {
        ...team,
        missions: missions.filter((mission) => mission.teamId === team.id).length,
        tasks: open.length,
        toApprove: open.filter((task) => task.status === "delivered" && task.assigneeId !== userId).length,
      };
    })
    .sort((a, b) => b.toApprove - a.toApprove || a.name.localeCompare(b.name, "pt-BR"));
}
