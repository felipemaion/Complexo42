import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import {
  boardColumns,
  boardMoves,
  dueAfterMission,
  filterEntries,
  filterQuery,
  missionSummary,
  parseMissionFilter,
  readTeamWork,
  readTemplateAnchors,
  saveAnchors,
  scheduleTasks,
  todayBr,
  type BoardMove,
} from "@/modules/team-work";
import { readManagedTeams } from "@/modules/teams";
import { missionBoardPath, teamTimelinePath, teamWorkPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { buttonClass, cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { DependencyMarks } from "../../../../dependency-parts";
import { ActionButton, dateBr, Field, inputClass, Outcome, OverdueMark } from "../../../../forms";
import { KeptForm, KeptSubmit } from "../../../../kept-form";
import { keptTemplateAction, templateAction } from "../../../../modelos/actions";
import { MissionFilters } from "../../../../mission-filters";
import { ItemsBadge } from "../../../../item-parts";
import { MissionSummaryLine, MissionTabs } from "../../../../schedule-parts";

export const metadata: Metadata = { title: instance.teamWork.boardTitle };

const text = instance.teamWork;
const moveLabel: Record<BoardMove, string> = { start: text.start, deliver: text.deliver, approve: text.approve, return: text.giveBack };

type Props = Readonly<{
  params: Promise<{ id: string; missao: string }>;
  searchParams: Promise<{ erro?: string; ok?: string; pessoa?: string; situacao?: string; minhas?: string }>;
}>;

// O quadro de uma missão (#432, ADR 0019 §3; ADR 0024 §5): as colunas são o `status`, com resumo, filtros e contagem.
// Move por botão (teclado e toque); cada função do banco confere quem chama (R15). Sem contagem por pessoa. Quem não é
// membro nem coordena recebe 404.
export default async function MissionBoardPage({ params, searchParams }: Props) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const [{ id, missao }, query] = await Promise.all([params, searchParams]);
  const [managed, anchors] = await Promise.all([readManagedTeams(client, user.id), readTemplateAnchors(client, user.id)]);
  const team = await readTeamWork(client, id, user.id, managed.teams.some((t) => t.id === id), decryptField);
  const mission = team?.missions.find((m) => m.id === missao);
  if (!team || !mission) notFound();
  const filter = parseMissionFilter(query);
  const kept = [...new URLSearchParams(filterQuery(filter))];
  const path = missionBoardPath(team.id, mission.id);
  // ADR 0024: quem a tarefa espera e o risco. Enquanto espera, "Iniciar" não aparece (P2); o banco recusa de todo jeito.
  const entries = scheduleTasks(mission.tasks, todayBr());
  const schedule = new Map(entries.map((entry) => [entry.task.id, entry]));
  const shown = filterEntries(entries, filter, user.id).map((entry) => entry.task);
  const nameOf = (personId: string) => team.people.find((p) => p.id === personId)?.name ?? text.unnamed;
  // Fatia 13: onde salvar a missão como modelo. O caminho da equipe vem da coordenação ou da liderança.
  const teamPath = managed.teams.find((t) => t.id === team.id)?.path ?? anchors.find((a) => a.id === team.id)?.path;
  const saveOptions = team.canRun && teamPath && mission.tasks.length > 0 ? saveAnchors({ id: team.id, path: teamPath }, anchors) : [];
  const canCreate = mission.status === "open" && (team.canRun || team.people.some((p) => p.id === user.id && p.isMember));
  return (
    <PageShell width="wide">
      <h1 className="text-3xl font-bold break-words sm:text-4xl">{mission.title}</h1>
      <p className="text-base break-words text-ink-muted">
        {team.name} · {text.missionStatus[mission.status]} · {text.dueOn.replace("{date}", dateBr(mission.dueOn))}
      </p>
      <MissionTabs teamId={team.id} missionId={mission.id} current="board" />
      <Outcome ok={query.ok} error={query.erro} />
      {mission.tasks.length === 0 ? (
        <div className={`${cardClass()} items-start`} data-testid="mission-empty">
          <p className="text-base">{text.missionEmpty}</p>
          {canCreate && (
            <Link href={`${teamWorkPath(team.id)}?abrir=${mission.id}#missao-${mission.id}`} className={buttonClass("primary", "md")}>
              {text.missionEmptyAction}
            </Link>
          )}
        </div>
      ) : (
        <>
          <MissionSummaryLine summary={missionSummary(entries)} />
          <MissionFilters path={path} filter={filter} team={team} me={user.id} />
          {shown.length === 0 && (
            <p className={noticeClass("info")} role="status">
              {text.filterEmpty}
            </p>
          )}
          <div className="grid min-w-0 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {boardColumns(shown, user.id, false).map((column) => (
              <section key={column.status} aria-labelledby={`column-${column.status}`} className={`${cardClass()} min-w-0 content-start`} data-testid={`column-${column.status}`}>
                <h2 id={`column-${column.status}`} className="text-xl font-bold">
                  {text.columnCount.replace("{status}", text.status[column.status]).replace("{count}", String(column.tasks.length))}
                </h2>
                {column.tasks.length === 0 ? (
                  <p className="text-base text-ink-muted">{text.columnEmpty}</p>
                ) : (
                  <ul className="flex min-w-0 flex-col gap-3">
                    {column.tasks.map((task) => (
                      <li key={task.id} className="flex min-w-0 flex-col gap-2 border-t border-line pt-3" data-testid="board-task">
                        <h3 className="text-lg font-bold break-words">{task.title}</h3>
                        <OverdueMark dueOn={task.dueOn} status={task.status} />
                        <DependencyMarks task={task} entry={schedule.get(task.id)} tasks={mission.tasks} />
                        <ItemsBadge items={task.items} />
                        <p className="text-base break-words text-ink-muted">
                          {task.assigneeId === null ? text.noOne : nameOf(task.assigneeId)} · {text.dueOn.replace("{date}", dateBr(task.dueOn))}
                        </p>
                        {dueAfterMission(task.dueOn, mission.dueOn) && <p className={noticeClass("info")}>{text.lateForMission}</p>}
                        <div className="flex min-w-0 flex-wrap gap-3">
                          {mission.status === "open" &&
                            boardMoves(task, user.id, team.canRun)
                              .filter((move) => move !== "start" || (schedule.get(task.id)?.waitingOn.length ?? 0) === 0)
                              .map((move) => (
                                <ActionButton key={move} action={move} target={task.id} back={team.id} label={moveLabel[move]} about={task.title}>
                                  <input type="hidden" name="quadro" value={mission.id} />
                                  {kept.map(([key, value]) => (
                                    <input key={key} type="hidden" name={`filtro_${key}`} value={value} />
                                  ))}
                                </ActionButton>
                              ))}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        </>
      )}
      {saveOptions.length > 0 && (
        <details className="min-w-0" data-testid="save-as-template">
          <summary className={`${buttonClass("secondary", "md")} w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>{text.templates.saveTitle}</summary>
          <KeptForm action={templateAction} keptAction={keptTemplateAction} errors={text.errors} label={text.templates.saveTitle} className={`${cardClass()} mt-3 flex min-w-0 flex-col gap-3`}>
            <input type="hidden" name="acao" value="tpl_from_mission" />
            <input type="hidden" name="alvo" value={mission.id} />
            <p className="text-base break-words">{text.templates.saveHint}</p>
            <p className="text-base break-words text-ink-muted">{text.templates.saveNoPeople}</p>
            <Field label={text.titleLabel}>
              <input name="titulo" required pattern=".*\S.*" minLength={3} maxLength={120} defaultValue={mission.title} className={inputClass} />
            </Field>
            <Field label={text.templates.anchorLabel}>
              <select name="ancora" required defaultValue={saveOptions[0]?.id} className={inputClass}>
                {saveOptions.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </Field>
            <KeptSubmit className={buttonClass("primary", "md")} pendingLabel={instance.activities.saving}>
              {text.templates.saveAs}
            </KeptSubmit>
          </KeptForm>
        </details>
      )}
      <Link href={teamTimelinePath(team.id, mission.id)} className={`${textLinkClass()} self-start`}>
        {text.timelineLink}
      </Link>
      <Link href={teamWorkPath(team.id)} className={`${textLinkClass()} self-center`}>
        {text.backToTeam}
      </Link>
    </PageShell>
  );
}
