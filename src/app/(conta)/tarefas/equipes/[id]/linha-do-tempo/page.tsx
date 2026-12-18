import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { parseTimelineQuery, readTeamWork, readTimeline, whenBr, type TimelineItem } from "@/modules/team-work";
import { readManagedTeams } from "@/modules/teams";
import { teamTimelinePath, teamWorkPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { dateBr } from "../../../forms";

export const metadata: Metadata = { title: instance.teamWork.timelineTitle };

const text = instance.teamWork;

function details(item: TimelineItem): string[] {
  const who = (person: { name: string | null }) => person.name ?? text.unnamed;
  const lines: string[] = [];
  const actor = item.actor;
  if (actor) lines.push(text.timelineBy.replace("{name}", () => who(actor)));
  const subject = item.subject;
  if (subject) lines.push((item.assigned ? text.timelineTo : text.timelineAbout).replace("{name}", () => who(subject)));
  if (item.oldDueOn && item.newDueOn) lines.push(text.timelineDueChange.replace("{old}", dateBr(item.oldDueOn)).replace("{date}", dateBr(item.newDueOn)));
  else if (item.newDueOn) lines.push(text.dueOn.replace("{date}", dateBr(item.newDueOn)));
  if (item.reason) lines.push(text.timelineReason.replace("{reason}", text.reasons[item.reason]));
  // Subitem (ADR 0025): o título, ou "Subitem removido" quando ele já saiu da tarefa.
  if (item.event === "task_item_done" || item.event === "task_item_undone") {
    lines.push(item.itemTitle === null ? text.timelineItemRemoved : text.timelineItem.replace("{title}", () => item.itemTitle ?? ""));
  }
  return lines;
}

type Props = Readonly<{ params: Promise<{ id: string }>; searchParams: Promise<{ missao?: string; antes?: string }> }>;

// A linha do tempo da equipe ou de uma missão (#433, ADR 0019 §4 e §7). O que cada pessoa lê é decidido no banco
// (`team_timeline`). Sem contagem nem ranking. Quem não é membro nem coordena recebe 404.
export default async function TeamTimelinePage({ params, searchParams }: Props) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const [{ id }, raw] = await Promise.all([params, searchParams]);
  const managed = await readManagedTeams(client, user.id);
  const team = await readTeamWork(client, id, user.id, managed.teams.some((t) => t.id === id), decryptField);
  if (!team) notFound();
  const query = parseTimelineQuery(raw);
  const mission = query.missionId === null ? null : team.missions.find((m) => m.id === query.missionId);
  if (mission === undefined) notFound();
  const timeline = await readTimeline(client, team.id, query, decryptField);
  const base = teamTimelinePath(team.id, mission?.id);
  const missionTitle = (missionId: string) => team.missions.find((m) => m.id === missionId)?.title;
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold break-words sm:text-4xl">{text.timelineTitle}</h1>
      <p className="text-base break-words text-ink-muted">{mission ? `${team.name} · ${mission.title}` : team.name}</p>
      {mission && (
        <Link href={teamTimelinePath(team.id)} className={`${textLinkClass()} self-start`}>
          {text.timelineAll}
        </Link>
      )}
      {timeline === null ? (
        <p role="alert" className={noticeClass("error")}>
          {text.errors.failed}
        </p>
      ) : timeline.items.length === 0 ? (
        <p className="text-lg text-ink-muted">{text.timelineEmpty}</p>
      ) : (
        <ol className={`${cardClass()} min-w-0 gap-0! py-1! sm:py-2!`}>
          {timeline.items.map((item) => (
            <li key={item.id} className="flex min-w-0 flex-col border-t border-line py-2 first:border-t-0" data-testid="timeline-item">
              <h2 className="text-lg font-bold break-words">
                {item.assigned ? text.timelineCreatedAssigned : text.events[item.event]}
                {item.taskTitle && <span className="font-normal"> · {item.taskTitle}</span>}
              </h2>
              <p className="text-base break-words text-ink-muted">
                <time dateTime={item.at}>{whenBr(item.at)}</time>
                {[!mission && missionTitle(item.missionId) ? text.timelineMission.replace("{title}", () => missionTitle(item.missionId) ?? "") : null, ...details(item)]
                  .filter(Boolean)
                  .map((line) => ` · ${line}`)}
              </p>
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap justify-center gap-4">
        {query.before !== null && (
          <Link href={base} className={textLinkClass()}>
            {text.timelineNewest}
          </Link>
        )}
        {timeline?.next && (
          <Link href={`${base}${base.includes("?") ? "&" : "?"}antes=${timeline.next}`} className={textLinkClass()}>
            {text.timelineOlder}
          </Link>
        )}
      </div>
      <Link href={teamWorkPath(team.id)} className={`${textLinkClass()} self-center`}>
        {text.backToTeam}
      </Link>
    </PageShell>
  );
}
