import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { readTeamWork, scheduleTasks, todayBr } from "@/modules/team-work";
import { readManagedTeams } from "@/modules/teams";
import { teamWorkPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { PageShell, textLinkClass } from "@/modules/ui";
import { dateBr, Outcome } from "../../../../../forms";
import { MissionLine } from "../../../../../schedule-line-parts";
import { MissionGantt, MissionTabs } from "../../../../../schedule-parts";

export const metadata: Metadata = { title: instance.teamWork.scheduleTitle };

const text = instance.teamWork;

type Props = Readonly<{ params: Promise<{ id: string; missao: string }>; searchParams: Promise<{ erro?: string; ok?: string }> }>;

// O cronograma de uma missão (ADR 0024 §5): Gantt a partir de 768 px e linha do tempo no celular, com os
// mesmos movimentos do quadro. Quem não é membro nem coordena recebe 404, como no quadro. Os cálculos são do módulo (`scheduleTasks`, `ganttLayout`).
export default async function MissionSchedulePage({ params, searchParams }: Props) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const [{ id, missao }, query] = await Promise.all([params, searchParams]);
  const managed = await readManagedTeams(client, user.id);
  const team = await readTeamWork(client, id, user.id, managed.teams.some((t) => t.id === id), decryptField);
  const mission = team?.missions.find((m) => m.id === missao);
  if (!team || !mission) notFound();
  const today = todayBr();
  const entries = scheduleTasks(mission.tasks, today);
  const nameOf = (personId: string | null) => (personId === null ? text.noOne : (team.people.find((p) => p.id === personId)?.name ?? text.unnamed));
  return (
    <PageShell width="wide">
      <h1 className="text-3xl font-bold break-words sm:text-4xl">{mission.title}</h1>
      <p className="text-base break-words text-ink-muted">
        {team.name} · {text.missionStatus[mission.status]} · {text.dueOn.replace("{date}", dateBr(mission.dueOn))}
      </p>
      <MissionTabs teamId={team.id} missionId={mission.id} current="schedule" />
      <Outcome ok={query.ok} error={query.erro} />
      {entries.length === 0 ? (
        <p className="text-base text-ink-muted">{text.scheduleEmpty}</p>
      ) : (
        <>
          <MissionGantt entries={entries} tasks={mission.tasks} teamId={team.id} today={today} missionDue={mission.dueOn} />
          <MissionLine entries={entries} mission={mission} team={team} me={user.id} today={today} nameOf={nameOf} />
        </>
      )}
      <Link href={teamWorkPath(team.id)} className={`${textLinkClass()} self-center`}>
        {text.backToTeam}
      </Link>
    </PageShell>
  );
}
