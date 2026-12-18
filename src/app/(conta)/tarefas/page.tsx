import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { readMyActivities, singleList } from "@/modules/activities";
import { sessionHouseClient } from "@/modules/houses";
import { coordinationOverview, dueAfterMission, myActions, readMyTasks, readMyTeams, readOpenWork } from "@/modules/team-work";
import { readManagedTeams } from "@/modules/teams";
import { HOME_PATH, TASKS_PATH, teamWorkPath, TEMPLATES_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { ActivityCard, ActivityOutcome, readMyLinks } from "./activity-parts";
import { RunTeams, TaskForMe, TaskTabs } from "./coordination-parts";
import { dateBr, OverdueMark, OwnActions, Outcome } from "./forms";

export const metadata: Metadata = { title: instance.teamWork.title };

// "Minhas tarefas" (#431, ADR 0019; #527, ADR 0021): uma lista só com as tarefas de equipe e as atividades da Nacional,
// do estado e da casa, e o caminho para as equipes.
// Quem coordena equipes (líder, monitor ou coordenação da árvore) ganha a aba "Que eu coordeno" (#673).
export default async function MyTasksPage({ searchParams }: Readonly<{ searchParams: Promise<{ erro?: string; ok?: string; de?: string; aba?: string; abrir?: string }> }>) {
  const { user, client: profileClient } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const [tasks, teams, activities, managed, query] = await Promise.all([
    readMyTasks(client, user.id),
    readMyTeams(client, user.id),
    readMyActivities(client),
    readManagedTeams(client, user.id),
    searchParams,
  ]);
  // Só as equipes que a pessoa coordena ou de que é membro: sem o filtro, a Nacional leria o país inteiro (#673).
  const [work, myLinks] = await Promise.all([
    readOpenWork(client, [...managed.teams, ...(teams ?? [])].map((team) => team.id)),
    readMyLinks(client, profileClient, user.id, activities ?? []),
  ]);
  const text = instance.teamWork;
  // Falha só na leitura das missões: avisa no lugar dos números e não esconde as tarefas da pessoa.
  const workError = work === null && (
    <p role="alert" className={noticeClass("error")}>
      {text.errors.failed}
    </p>
  );
  const led = (teams ?? []).filter((team) => team.isLead).map((team) => ({ id: team.id, name: team.name, parentName: null }));
  // A da coordenação vem depois e vence a repetida: ela traz o nome da unidade de cima.
  const coordinated = coordinationOverview([...led, ...managed.teams], work?.missions ?? [], work?.tasks ?? [], user.id);
  const run = coordinated.length > 0 && query.aba === "coordeno";
  const teamName = new Map((teams ?? []).map((team) => [team.id, team.name]));
  const forMe = (work?.missions ?? []).flatMap((mission) => {
    const team = teamName.get(mission.teamId);
    return team ? [{ id: mission.id, label: `${mission.title} · ${team}` }] : [];
  });
  const list = tasks && singleList(tasks, activities ?? []);
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      {query.de === "atividade" ? <ActivityOutcome ok={query.ok} error={query.erro} /> : <Outcome ok={query.ok} error={query.erro} />}
      {list === null || teams === null ? (
        <p role="alert" className={noticeClass("error")}>
          {text.errors.failed}
        </p>
      ) : (
        <>
          {coordinated.length > 0 && <TaskTabs path={TASKS_PATH} run={run} mine={list.length} coordinated={coordinated.length} />}
          {run ? (
            <>
              {workError || <RunTeams teams={coordinated} />}
              {/* Modelos de missão (ADR 0025): de quem coordena ou lidera, como esta aba. */}
              <Link href={TEMPLATES_PATH} className={`${textLinkClass()} w-fit`} data-testid="templates-link">
                {text.templates.link}
              </Link>
            </>
          ) : (
            <>
              {workError || (teams.length > 0 && <TaskForMe userId={user.id} missions={forMe} open={Boolean(query.abrir)} mine={list.map((entry) => entry.item.id).join()} />)}
              {/* A falha nas atividades avisa e não esconde as tarefas de equipe. */}
              {activities === null && (
                <p role="alert" className={noticeClass("error")}>
                  {instance.activities.errors.load}
                </p>
              )}
              {list.length === 0 && activities !== null ? (
                <p className="text-lg text-ink-muted">{text.mineEmpty}</p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {list.map((entry) => {
                    if (entry.kind === "activity") return <ActivityCard key={entry.item.id} activity={entry.item} links={myLinks.get(entry.item.id)} />;
                    const task = entry.item;
                    return (
                      <li key={task.id} className={`${cardClass()} min-w-0`} data-testid="my-task">
                        <h2 className="text-lg font-bold break-words">{task.title}</h2>
                        <OverdueMark dueOn={task.dueOn} status={task.status} />
                        <p className="text-base break-words text-ink-muted">
                          {task.missionTitle} · {text.status[task.status]} · {text.dueOn.replace("{date}", dateBr(task.dueOn))}
                        </p>
                        {dueAfterMission(task.dueOn, task.missionDueOn) && <p className={noticeClass("info")}>{text.lateForMission}</p>}
                        <div className="flex min-w-0 flex-wrap gap-3">
                          <OwnActions actions={myActions(task, user.id)} taskId={task.id} title={task.title} openItems={task.openItems} />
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
        </>
      )}
      <Link href={HOME_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.homeBackLink}
      </Link>
    </PageShell>
  );
}
