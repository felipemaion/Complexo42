import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { readMyActivities, singleList } from "@/modules/activities";
import { sessionHouseClient } from "@/modules/houses";
import { dueAfterMission, myActions, readMyTasks, readMyTeams } from "@/modules/team-work";
import { HOME_PATH, teamWorkPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { ActivityCard, ActivityOutcome } from "./activity-parts";
import { dateBr, OwnActions, Outcome } from "./forms";

export const metadata: Metadata = { title: instance.teamWork.title };

// "Minhas tarefas" (#431, ADR 0019; #527, ADR 0021): uma lista só com as tarefas de equipe e as atividades da Nacional,
// do estado e da casa, e o caminho para as equipes.
export default async function MyTasksPage({ searchParams }: Readonly<{ searchParams: Promise<{ erro?: string; ok?: string; de?: string }> }>) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const [tasks, teams, activities, query] = await Promise.all([readMyTasks(client, user.id), readMyTeams(client, user.id), readMyActivities(client), searchParams]);
  const text = instance.teamWork;
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      {query.de === "atividade" ? <ActivityOutcome ok={query.ok} error={query.erro} /> : <Outcome ok={query.ok} error={query.erro} />}
      {tasks === null || teams === null ? (
        <p role="alert" className={noticeClass("error")}>
          {text.errors.failed}
        </p>
      ) : (
        <>
          {/* A falha nas atividades avisa e não esconde as tarefas de equipe. */}
          {activities === null && (
            <p role="alert" className={noticeClass("error")}>
              {instance.activities.errors.load}
            </p>
          )}
          {tasks.length === 0 && activities?.length === 0 ? (
            <p className="text-lg text-ink-muted">{text.mineEmpty}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {singleList(tasks, activities ?? []).map((entry) => {
                if (entry.kind === "activity") return <ActivityCard key={entry.item.id} activity={entry.item} />;
                const task = entry.item;
                return (
                  <li key={task.id} className={`${cardClass()} min-w-0`} data-testid="my-task">
                    <h2 className="text-lg font-bold break-words">{task.title}</h2>
                    <p className="text-base break-words text-ink-muted">
                      {task.missionTitle} · {text.status[task.status]} · {text.dueOn.replace("{date}", dateBr(task.dueOn))}
                    </p>
                    {dueAfterMission(task.dueOn, task.missionDueOn) && <p className={noticeClass("info")}>{text.lateForMission}</p>}
                    <div className="flex min-w-0 flex-wrap gap-3">
                      <OwnActions actions={myActions(task, user.id)} taskId={task.id} title={task.title} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <section aria-labelledby="my-teams" className="flex flex-col gap-3">
            <h2 id="my-teams" className="text-xl font-bold">
              {text.teamsTitle}
            </h2>
            {teams.length === 0 ? (
              <p className="text-lg text-ink-muted">{text.teamsEmpty}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {teams.map((team) => (
                  <li key={team.id}>
                    <Link href={teamWorkPath(team.id)} className={`${textLinkClass()} break-words`}>
                      {team.name}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
      <Link href={HOME_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.homeBackLink}
      </Link>
    </PageShell>
  );
}
