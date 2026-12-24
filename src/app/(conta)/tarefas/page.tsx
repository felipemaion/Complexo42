import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { readMyActivities, singleList } from "@/modules/activities";
import { sessionHouseClient } from "@/modules/houses";
import { coordinationOverview, countTasks, matchesCounter, mineCounters, parseCounter, runCounters, missionCards, missionsSchedule, readMissionTasks, readMyTasks, readMyTeams, readOpenWork, readRunTasks, readScheduleTasks, readTeamNames, runAgenda, todayBr } from "@/modules/team-work";
import { readManagedTeams } from "@/modules/teams";
import { HOME_PATH, teamWorkPath, TEMPLATES_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { ActivityOutcome, readMyLinks } from "./activity-parts";
import { countableOf, TaskAgenda } from "./agenda-parts";
import { TaskCounters } from "./counter-parts";
import { RunTeams, TaskForMe, TaskTabs, type TaskTab } from "./coordination-parts";
import { Outcome } from "./forms";
import { RunTaskAgenda } from "./run-agenda-parts";
import { MissionFilterNote, MissionPanel } from "./mission-panel";
import { MissionsSchedule } from "./missions-schedule-parts";

/** Quem coordena a árvore toda pode ter milhares: a tela mostra as primeiras, e a contagem de cada faixa é a inteira. */
const RUN_SHOWN = 20;
/** As equipes ao lado da agenda; a lista inteira, com busca e páginas, é a da coordenação. */
const TEAMS_SHOWN = 10;
/** O cronograma de todas as missões mostra as de prazo mais próximo (`readOpenWork` já ordena por prazo). */
const MISSIONS_SHOWN = 20;

export const metadata: Metadata = { title: instance.teamWork.title };

// "Minhas tarefas" (#431, ADR 0019; #527, ADR 0021): uma lista só com as tarefas de equipe e as atividades da Nacional,
// do estado e da casa, em faixas de prazo, e o caminho para as equipes.
// Quem coordena equipes (líder, monitor ou coordenação da árvore) ganha a aba "Coordeno" (#673).
export default async function MyTasksPage({ searchParams }: Readonly<{ searchParams: Promise<{ erro?: string; ok?: string; de?: string; aba?: string; missao?: string; so?: string; abrir?: string }> }>) {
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
  const missions = work?.missions ?? [];
  const run = coordinated.length > 0 && query.aba === "coordeno";
  const planned = !run && query.aba === "cronograma" ? missions.slice(0, MISSIONS_SHOWN) : [];
  const tab: TaskTab = run ? "run" : planned.length > 0 ? "schedule" : "mine";
  const teamName = new Map((teams ?? []).map((team) => [team.id, team.name]));
  const forMe = (work?.missions ?? []).flatMap((mission) => {
    const team = teamName.get(mission.teamId);
    return team ? [{ id: mission.id, label: `${mission.title} · ${team}` }] : [];
  });
  const list = tasks && singleList(tasks, activities ?? []);
  const runOnly = parseCounter(query.so, runCounters);
  const runTasks = run ? await readRunTasks(client, coordinated.map((team) => team.id)) : [];
  const agenda = runTasks && runAgenda(runTasks, new Set((work?.missions ?? []).map((mission) => mission.id)), user.id, todayBr(), RUN_SHOWN, runOnly);
  const planTasks = tab === "schedule" ? await readScheduleTasks(client, planned.map((mission) => mission.id)) : [];
  // Só os nomes das equipes que aparecem na tela.
  const namedTeams = tab === "schedule" ? planned.map((mission) => mission.teamId) : (agenda?.bands.flatMap((band) => band.items.map((task) => task.teamId)) ?? []);
  const people = await readTeamNames(client, namedTeams, decryptField);
  const myMissions = (work?.missions ?? []).filter((mission) => teamName.has(mission.teamId));
  const progress = tab !== "mine" ? null : await readMissionTasks(client, myMissions.map((mission) => mission.id));
  const cards = missionCards(myMissions, progress, teamName, todayBr());
  // Só filtra por missão que está na lista: qualquer outro valor da URL mostra tudo.
  const selected = cards.find((card) => card.id === query.missao);
  const inMission = selected ? (list ?? []).filter((entry) => entry.kind === "task" && entry.item.missionId === selected.id) : (list ?? []);
  const only = parseCounter(query.so, mineCounters);
  const shown = only ? inMission.filter((entry) => matchesCounter(only, countableOf(entry), todayBr())) : inMission;
  return (
    <PageShell width={tab !== "mine" || cards.length > 0 ? "wide" : "content"}>
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      {query.de === "atividade" ? <ActivityOutcome ok={query.ok} error={query.erro} /> : <Outcome ok={query.ok} error={query.erro} />}
      {list === null || teams === null ? (
        <p role="alert" className={noticeClass("error")}>
          {text.errors.failed}
        </p>
      ) : (
        <>
          {(coordinated.length > 0 || missions.length > 0) && <TaskTabs current={tab} mine={list.length} coordinated={coordinated.length} hasMissions={missions.length > 0} />}
          {tab === "schedule" ? (
            planTasks ? (
              <MissionsSchedule
                schedule={missionsSchedule(planned, planTasks, todayBr())}
                total={missions.length}
                teamNames={new Map([...teamName, ...coordinated.map((team) => [team.id, team.name] as const)])}
                people={people}
                today={todayBr()}
              />
            ) : (
              <p role="alert" className={noticeClass("error")}>
                {text.errors.failed}
              </p>
            )
          ) : run ? (
            <>
              {agenda && <TaskCounters counts={agenda.counts} offered={runCounters} current={runOnly} place={{ aba: "coordeno" }} />}
              {workError || (
                <div className="grid min-w-0 gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
                  <div className="flex min-w-0 flex-col gap-6">
                    {agenda ? (
                      <RunTaskAgenda
                        agenda={agenda}
                        me={user.id}
                        missionTitles={new Map((work?.missions ?? []).map((mission) => [mission.id, mission.title]))}
                        teamNames={new Map(coordinated.map((team) => [team.id, team.name]))}
                        people={people}
                        only={runOnly}
                      />
                    ) : (
                      <p role="alert" className={noticeClass("error")}>
                        {text.errors.failed}
                      </p>
                    )}
                  </div>
                  <section aria-labelledby="run-teams" className="flex min-w-0 flex-col gap-3">
                    <h2 id="run-teams" className="text-xl font-bold">
                      {text.runAgenda.teams}
                    </h2>
                    {/* Só quem tem papel de coordenação abre a lista inteira; quem só lidera vê todas as suas aqui. */}
                    <RunTeams teams={managed.teams.length > TEAMS_SHOWN ? coordinated.slice(0, TEAMS_SHOWN) : coordinated} />
                    {managed.teams.length > TEAMS_SHOWN && (
                      <Link href="/coordenacao/equipes" className={`${textLinkClass()} w-fit`} data-testid="all-teams">
                        {text.runAgenda.allTeams.replace("{count}", String(coordinated.length))}
                      </Link>
                    )}
                  </section>
                </div>
              )}
              {/* Modelos de missão (ADR 0025): de quem coordena ou lidera, como esta aba. */}
              <Link href={TEMPLATES_PATH} className={`${textLinkClass()} w-fit`} data-testid="templates-link">
                {text.templates.link}
              </Link>
            </>
          ) : (
            <>
              <TaskCounters counts={countTasks(inMission.map(countableOf), todayBr())} offered={mineCounters} current={only} place={{ missao: selected?.id }} />
              <div className={cards.length > 0 ? "grid min-w-0 gap-6 lg:grid-cols-[18rem_minmax(0,1fr)] lg:items-start lg:gap-8" : "contents"}>
                {cards.length > 0 && <MissionPanel missions={cards} selected={selected?.id} />}
                <div className="flex min-w-0 flex-col gap-6">
                  {workError || (teams.length > 0 && <TaskForMe userId={user.id} missions={forMe} open={Boolean(query.abrir)} mine={list.map((entry) => entry.item.id).join()} mission={selected?.id} />)}
                  {selected && <MissionFilterNote title={selected.title} />}
                  {/* A falha nas atividades avisa e não esconde as tarefas de equipe. */}
                  {activities === null && (
                    <p role="alert" className={noticeClass("error")}>
                      {instance.activities.errors.load}
                    </p>
                  )}
                  {shown.length === 0 && (selected || only || activities !== null) ? (
                    <p className="text-lg text-ink-muted">{only ? text.counters.empty : selected ? text.missionPanel.empty : text.mineEmpty}</p>
                  ) : (
                    <TaskAgenda list={shown} userId={user.id} links={myLinks} isComplete={Boolean(selected) || activities !== null} mission={selected?.id} only={only} />
                  )}
                </div>
              </div>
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
