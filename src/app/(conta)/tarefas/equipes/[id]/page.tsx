import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { CONTACT_VISIBILITY_PATH } from "@/modules/profiles";
import { colleagues, dependencyControls, dueAfterMission, missionOwners, missionSummary, myActions, ownerName, readTeamWork, scheduleTasks, taskWorth, teamActions, todayBr, toRedistribute, type Mission, type Person, type ScheduledTask, type TeamTask, type TeamWork } from "@/modules/team-work";
import { readManagedTeams } from "@/modules/teams";
import { missionBoardPath, personPath, taskAnchor, TASKS_PATH, teamActivitiesPath, teamTimelinePath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { buttonClass, cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { workAction } from "../../actions";
import { PointsField, Worth } from "../../../pontos/parts";
import { KeptForm, KeptSubmit } from "../../kept-form";
import { DependencyMarks, DependencyPanel, RequiresApprovalField } from "../../dependency-parts";
import { MissionSummaryLine } from "../../schedule-parts";
import { OpenHashTarget } from "../../open-hash-target";
import { Checklist, ItemsEditor } from "../../item-parts";
import { ActionButton, dateBr, Field, Hidden, inputClass, OwnActions, Outcome, OverdueMark } from "../../forms";

export const metadata: Metadata = { title: instance.teamWork.title };

const text = instance.teamWork;
// `<summary>` com cara de botão, sem a seta do navegador (o "+" faz esse papel). Funciona sem JavaScript.
const disclosureClass = "w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden";
const nameOf = (people: Person[], id: string | null) => (id === null ? text.noOne : (people.find((p) => p.id === id)?.name ?? text.unnamed));

function PersonSelect({ people, label, empty, required = false }: Readonly<{ people: readonly { id: string; name: string | null }[]; label: string; empty: string; required?: boolean }>) {
  return (
    <Field label={label}>
      <select name="pessoa" required={required} defaultValue="" className={inputClass}>
        <option value="">{empty}</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name ?? text.unnamed}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Botão que abre e fecha um formulário sem JavaScript: aberto, diz que um toque fecha (#671). */
function FormToggle({ label, context }: Readonly<{ label: string; context?: string }>) {
  const suffix = context ? ` ${context}` : "";
  return (
    <summary className={`${buttonClass("secondary", "md")} ${disclosureClass}`}>
      <span className="group-open:hidden">
        <span aria-hidden="true">+ </span>
        {label}
        {suffix && <span className="sr-only">{suffix}</span>}
      </span>
      <span className="hidden group-open:inline">
        <span aria-hidden="true">× </span>
        {text.closeForm}
        <span className="sr-only">{` ${label}${suffix}`}</span>
      </span>
    </summary>
  );
}

/** No lugar de um seletor de responsável vazio: o motivo e onde resolver. Só quem coordena chega aqui. */
function NoMembers({ teamId }: Readonly<{ teamId: string }>) {
  return (
    <div className={noticeClass("info")}>
      <p>{text.noMembers}</p>
      <Link href={`/coordenacao/equipes/${teamId}`} className={textLinkClass()}>
        {text.noMembersLink}
      </Link>
    </div>
  );
}

function TextFields({ title, description, due, max }: Readonly<{ title?: string; description?: string | null; due?: string; max: number }>) {
  return (
    <>
      <Field label={text.titleLabel}>
        <input name="titulo" required pattern=".*\S.*" minLength={3} maxLength={120} defaultValue={title} className={inputClass} />
      </Field>
      <Field label={text.descriptionLabel}>
        <textarea name="descricao" maxLength={max} rows={3} defaultValue={description ?? ""} className={inputClass} />
      </Field>
      <p className="text-base text-ink-muted">{text.noPersonalData}</p>
      <Field label={text.dueLabel}>
        <input type="date" name="prazo" required defaultValue={due} className={inputClass} />
      </Field>
    </>
  );
}

function TaskCard({ task, mission, team, me, entry }: Readonly<{ task: TeamTask; mission: Mission; team: TeamWork; me: string; entry: ScheduledTask<TeamTask> | undefined }>) {
  const members = team.people.filter((p) => p.isMember && p.id !== task.assigneeId);
  const open = mission.status === "open";
  const actions = open ? teamActions(task, me, team.canRun) : [];
  // ADR 0025 §1: subitens só mudam com a tarefa aberta (o banco recusa o resto).
  const itemsOpen = open && (task.status === "todo" || task.status === "doing" || task.status === "delivered");
  const openItems = task.items.filter((item) => !item.done).length;
  return (
    <li id={taskAnchor(task.id)} className="flex min-w-0 flex-col gap-2 border-t border-line pt-3" data-testid="team-task">
      <h4 className="text-lg font-bold break-words">{task.title}</h4>
      <OverdueMark dueOn={task.dueOn} status={task.status} />
      <DependencyMarks task={task} entry={entry} tasks={mission.tasks} />
      {task.description && <p className="text-base break-words whitespace-pre-line">{task.description}</p>}
      <Checklist items={task.items} canMark={itemsOpen && (task.assigneeId === me || team.canRun)} back={team.id} />
      <p className="text-base break-words text-ink-muted">
        {text.status[task.status]} · {nameOf(team.people, task.assigneeId)} · {text.dueOn.replace("{date}", dateBr(task.dueOn))}
      </p>
      <Worth points={taskWorth(task)} />
      {dueAfterMission(task.dueOn, mission.dueOn) && <p className={noticeClass("info")}>{text.lateForMission}</p>}
      <div className="flex min-w-0 flex-wrap gap-3">
        {/* Enquanto espera outra tarefa, "Iniciar" não aparece (P2, ADR 0024); o banco recusa de todo jeito. */}
        {open && <OwnActions actions={myActions(task, me).filter((a) => a !== "start" || (entry?.waitingOn.length ?? 0) === 0)} taskId={task.id} title={task.title} back={team.id} openItems={openItems} />}
        {actions.includes("approve") && <ActionButton action="approve" target={task.id} back={team.id} label={text.approve} about={task.title} />}
        {actions.includes("return") && <ActionButton action="return" target={task.id} back={team.id} label={text.giveBack} about={task.title} />}
      </div>
      {actions.includes("due") && (
        <details className="min-w-0" data-testid="adjust-task">
          <summary className="cursor-pointer py-2 text-base font-semibold">{text.adjustTitle}</summary>
          <div className="flex min-w-0 flex-col gap-4 pt-2">
            {actions.includes("reassign") && (
              <form action={workAction} className="flex flex-col gap-3">
                <Hidden action="reassign" target={task.id} back={team.id} />
                <PersonSelect people={members} label={text.assigneeLabel} empty={text.choose} required />
                <button type="submit" className={buttonClass("secondary", "md")}>
                  {text.reassign}
                </button>
              </form>
            )}
            <form action={workAction} className="flex flex-col gap-3">
              <Hidden action="due" target={task.id} back={team.id} />
              <Field label={text.dueLabel}>
                <input type="date" name="prazo" required defaultValue={task.dueOn} className={inputClass} />
              </Field>
              <button type="submit" className={buttonClass("secondary", "md")}>
                {text.changeDue}
              </button>
            </form>
            {/* "Começa em" (P3, ADR 0024 §2): vazio, o cronograma calcula; o banco recusa início depois do prazo. */}
            <form action={workAction} className="flex flex-col gap-3">
              <Hidden action="inicio" target={task.id} back={team.id} />
              <Field label={text.startLabel}>
                <input type="date" name="inicio" defaultValue={task.startsOn ?? ""} max={task.dueOn} aria-describedby={`inicio-${task.id}`} className={inputClass} />
              </Field>
              <p id={`inicio-${task.id}`} className="text-base text-ink-muted">
                {text.startHint}
              </p>
              <button type="submit" className={buttonClass("secondary", "md")} aria-label={`${text.saveStart}: ${task.title}`}>
                {text.saveStart}
              </button>
            </form>
            {itemsOpen && <ItemsEditor taskId={task.id} title={task.title} items={task.items} back={team.id} />}
            <ActionButton action="cancel" target={task.id} back={team.id} label={text.cancelTask} about={task.title} />
          </div>
        </details>
      )}
      <DependencyPanel task={task} tasks={mission.tasks} controls={dependencyControls(task, mission.tasks, me, team.canRun, open)} back={team.id} />
    </li>
  );
}

// Propostas (#704): quem conduz aceita, com responsável e prazo, ou recusa; o autor vê a própria esperando.
function Proposals({ mission, team }: Readonly<{ mission: Mission; team: TeamWork }>) {
  if (mission.proposals.length === 0) return null;
  const members = team.people.filter((p) => p.isMember);
  return (
    <div className="flex min-w-0 flex-col gap-3 border-t border-line pt-3">
      <h4 className="text-lg font-bold">{text.proposalsTitle}</h4>
      <ul className="flex min-w-0 flex-col gap-4">
        {mission.proposals.map((proposal) => (
          <li key={proposal.id} className="flex min-w-0 flex-col gap-2" data-testid="proposal">
            <p className="text-lg font-semibold break-words">{proposal.title}</p>
            {proposal.description && <p className="text-base break-words whitespace-pre-line">{proposal.description}</p>}
            <p className="text-base break-words text-ink-muted">
              {text.proposedBy.replace("{name}", () => nameOf(team.people, proposal.createdBy))}
              {!team.canRun && ` · ${text.proposalWaiting}`}
            </p>
            {team.canRun && (
              <>
                <KeptForm errors={text.errors} className="flex flex-col gap-3">
                  <Hidden action="accept_proposal" target={proposal.id} back={team.id} />
                  <PersonSelect people={members} label={text.assigneeLabel} empty={text.choose} required />
                  <Field label={text.dueLabel}>
                    <input type="date" name="prazo" required className={inputClass} />
                  </Field>
                  <KeptSubmit className={buttonClass("primary", "md")} pendingLabel={instance.activities.saving}>
                    {text.accept}
                  </KeptSubmit>
                </KeptForm>
                <ActionButton action="reject_proposal" target={proposal.id} back={team.id} label={text.reject} about={proposal.title} />
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function TaskList({ collapse, label, children }: Readonly<{ collapse: boolean; label: string; children: React.ReactNode }>) {
  const list = <ul className="flex min-w-0 flex-col gap-3">{children}</ul>;
  if (!collapse) return list;
  return (
    <details className="group min-w-0" data-testid="mission-tasks">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-lg font-semibold [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="transition-transform group-open:rotate-90 motion-reduce:transition-none">
          ▸
        </span>
        {label}
      </summary>
      <div className="pt-3">{list}</div>
    </details>
  );
}

// Com muitas missões, as tarefas de cada uma vêm recolhidas: à vista ficam o resumo e o link do quadro (revisão do #730).
// O link para uma tarefa (`#tarefa-…`) abre o <details> sozinho nos navegadores atuais.
const COLLAPSE_FROM = 3;

function MissionCard({ mission, team, me, openTask, collapse }: Readonly<{ mission: Mission; team: TeamWork; me: string; openTask: boolean; collapse: boolean }>) {
  const open = mission.status === "open";
  const isMember = team.people.some((p) => p.id === me && p.isMember);
  const assignees = team.people.filter((p) => p.isMember && (team.canRun || p.id === me));
  const owners = missionOwners(team.people, me, team.canRun, text.meCoordinator);
  const entries = scheduleTasks(mission.tasks, todayBr());
  const schedule = new Map(entries.map((entry) => [entry.task.id, entry]));
  return (
    <li id={`missao-${mission.id}`} className={`${cardClass()} min-w-0`} data-testid="mission">
      <h3 className="text-xl font-bold break-words">{mission.title}</h3>
      {mission.description && <p className="text-base break-words whitespace-pre-line">{mission.description}</p>}
      <p className="text-base break-words text-ink-muted">
        {text.missionStatus[mission.status]} · {text.owner.replace("{name}", () => ownerName(team.people, mission.ownerId, me, { noOne: text.noOne, unnamed: text.unnamed, you: text.ownerYou, coordination: text.ownerCoordination }))} · {text.dueOn.replace("{date}", dateBr(mission.dueOn))}
      </p>
      {/* Fatia 7 (ADR 0024 §5): o mesmo resumo do quadro, para ver o andamento sem abrir a missão. */}
      {entries.length > 0 && <MissionSummaryLine summary={missionSummary(entries)} />}
      <Link href={missionBoardPath(team.id, mission.id)} className={`${textLinkClass()} self-start`} aria-label={`${text.boardLink}: ${mission.title}`}>
        {text.boardLink}
      </Link>
      {open && (team.canRun || isMember) && (
        <details className="group min-w-0" open={openTask} data-testid="new-task">
          <FormToggle label={text.newTask} context={text.inMission.replace("{mission}", () => mission.title)} />
          {assignees.length === 0 ? (
            <div className="pt-3">
              <NoMembers teamId={team.id} />
            </div>
          ) : (
            // A chave muda quando nasce uma tarefa: o formulário volta vazio e sem aviso.
            <KeptForm key={mission.tasks.length} errors={text.errors} className="flex flex-col gap-3 pt-3">
              {openTask && mission.tasks.length === 0 && <p className={noticeClass("info")}>{text.firstTaskHint}</p>}
              <Hidden action="create_task" target={mission.id} back={team.id} />
              <TextFields max={500} />
              {team.canRun ? <PersonSelect people={assignees} label={text.assigneeLabel} empty={text.choose} required /> : <input type="hidden" name="pessoa" value={me} />}
              <RequiresApprovalField id={`aprovacao-${mission.id}`} />
              {team.canRun && <PointsField id={`pontos-${mission.id}`} value={0} hint={text.pointsHint} />}
              <KeptSubmit className={buttonClass("primary", "md")} pendingLabel={instance.activities.saving}>
                {text.createTask}
              </KeptSubmit>
            </KeptForm>
          )}
        </details>
      )}
      {open && !team.canRun && isMember && (
        <details className="group min-w-0" data-testid="new-proposal">
          <FormToggle label={text.newProposal} context={text.inMission.replace("{mission}", () => mission.title)} />
          <KeptForm key={mission.proposals.length} errors={text.errors} className="flex flex-col gap-3 pt-3">
            <p className="text-base text-ink-muted">{text.proposalHint}</p>
            <Hidden action="propose" target={mission.id} back={team.id} />
            <Field label={text.titleLabel}>
              <input name="titulo" required pattern=".*\S.*" minLength={3} maxLength={120} className={inputClass} />
            </Field>
            <Field label={text.descriptionLabel}>
              <textarea name="descricao" maxLength={500} rows={3} className={inputClass} />
            </Field>
            <p className="text-base text-ink-muted">{text.noPersonalData}</p>
            <KeptSubmit className={buttonClass("primary", "md")} pendingLabel={instance.activities.saving}>
              {text.sendProposal}
            </KeptSubmit>
          </KeptForm>
        </details>
      )}
      <Proposals mission={mission} team={team} />
      {mission.tasks.length === 0 ? (
        <p className="text-base text-ink-muted">{text.tasksEmpty}</p>
      ) : (
        <TaskList collapse={collapse && !openTask} label={text.tasksToggle.replace("{count}", String(mission.tasks.length))}>
          {mission.tasks.map((task) => (
            <TaskCard key={task.id} task={task} mission={mission} team={team} me={me} entry={schedule.get(task.id)} />
          ))}
        </TaskList>
      )}
      {open && team.canRun && (
        <details className="min-w-0" data-testid="edit-mission">
          <summary className="cursor-pointer py-2 text-base font-semibold">{text.editMission}</summary>
          <div className="flex min-w-0 flex-col gap-4 pt-2">
            <KeptForm errors={text.errors} className="flex flex-col gap-3">
              <Hidden action="update_mission" target={mission.id} back={team.id} />
              <TextFields title={mission.title} description={mission.description} due={mission.dueOn} max={1000} />
              <PersonSelect people={owners} label={text.ownerLabel} empty={text.keepOwner} />
              <KeptSubmit className={buttonClass("secondary", "md")} pendingLabel={instance.activities.saving}>
                {text.saveMission}
              </KeptSubmit>
            </KeptForm>
            <ActionButton action="complete_mission" target={mission.id} back={team.id} label={text.completeMission} about={mission.title} />
            <ActionButton action="cancel_mission" target={mission.id} back={team.id} label={text.cancelMission} about={mission.title} />
          </div>
        </details>
      )}
    </li>
  );
}

// Colegas (#29): nome, a marca de líder e o link do perfil. O contato fica no perfil, onde "ver contato" só aparece para o
// que o colega liberou para a equipe (ADR 0010, `contact_access`), e cada acesso é auditado. Aqui não vai contato nenhum.
function Colleagues({ team, me }: Readonly<{ team: TeamWork; me: string }>) {
  const list = colleagues(team.people, me);
  return (
    <section aria-labelledby="colleagues" className={cardClass()} data-testid="colleagues">
      <h2 id="colleagues" className="text-xl font-bold">
        {text.colleaguesTitle}
      </h2>
      {list.length === 0 ? (
        <p className="text-lg text-ink-muted">{text.colleaguesEmpty}</p>
      ) : (
        <ul className="flex min-w-0 flex-col gap-3">
          {list.map((c) => (
            <li key={c.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4" data-testid="colleague">
              <span className="text-lg break-words">
                {c.name ?? text.unnamed}
                {c.isLead && <span className="text-ink-muted"> · {text.colleagueLead}</span>}
              </span>
              <Link href={personPath(c.id)} className={textLinkClass()} aria-label={`${text.colleagueLink}: ${c.name ?? text.unnamed}`}>
                {text.colleagueLink}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="text-base text-ink-muted">
        {text.colleaguesNote}{" "}
        <Link href={CONTACT_VISIBILITY_PATH} className={textLinkClass()}>
          {text.colleaguesSettings}
        </Link>
        .
      </p>
    </section>
  );
}

// As missões e tarefas de uma equipe (#431, ADR 0019). Quem não é membro nem coordena recebe 404. Os botões são só
// conforto (R15): cada função do banco confere quem chama.
export default async function TeamWorkPage({ params, searchParams }: Readonly<{ params: Promise<{ id: string }>; searchParams: Promise<{ erro?: string; ok?: string; abrir?: string }> }>) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const managed = await readManagedTeams(client, user.id);
  const team = await readTeamWork(client, id, user.id, managed.teams.some((t) => t.id === id), decryptField);
  if (!team) notFound();
  const unassigned = toRedistribute(team.missions.filter((m) => m.status === "open").flatMap((m) => m.tasks), user.id, team.canRun);
  const owners = missionOwners(team.people, user.id, team.canRun, text.meCoordinator);
  const isMember = team.people.some((p) => p.id === user.id && p.isMember);
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold break-words sm:text-4xl">{team.name}</h1>
      <Outcome ok={query.ok} error={query.erro} />
      <nav aria-label={text.sectionsLabel}>
        <ul className="flex flex-wrap gap-x-4">
          <li>
            <a href="#missions" className={textLinkClass()}>
              {text.missionsTitle}
            </a>
          </li>
          {isMember && (
            <li>
              <a href="#colleagues" className={textLinkClass()}>
                {text.peopleNav}
              </a>
            </li>
          )}
          {team.canRun && (
            <li>
              <Link href={teamActivitiesPath(team.id)} className={textLinkClass()}>
                {instance.activities.teamLink}
              </Link>
            </li>
          )}
          <li>
            <Link href={teamTimelinePath(team.id)} className={textLinkClass()}>
              {text.timelineLink}
            </Link>
          </li>
        </ul>
      </nav>
      {unassigned.length > 0 && (
        <section aria-labelledby="unassigned" className={cardClass()} data-testid="unassigned">
          <h2 id="unassigned" className="text-xl font-bold">
            {text.unassignedTitle}
          </h2>
          <ul className="flex flex-col gap-2">
            {unassigned.map((task) => (
              <li key={task.id} className="text-lg break-words">
                {task.title} · {text.dueOn.replace("{date}", dateBr(task.dueOn))} <OverdueMark dueOn={task.dueOn} status={task.status} />
              </li>
            ))}
          </ul>
          {team.canRun && <p className="text-base text-ink-muted">{text.unassignedHint}</p>}
        </section>
      )}
      <section aria-labelledby="missions" className="flex flex-col gap-3">
        <h2 id="missions" className="text-2xl font-bold">
          {text.missionsTitle}
        </h2>
        {team.missions.length >= COLLAPSE_FROM && <OpenHashTarget />}
        {team.missions.length === 0 ? (
          <p className="text-lg text-ink-muted">{text.missionsEmpty}</p>
        ) : (
          <ul className="flex min-w-0 flex-col gap-4">
            {team.missions.map((mission) => (
              <MissionCard key={mission.id} mission={mission} team={team} me={user.id} openTask={query.abrir === mission.id} collapse={team.missions.length >= COLLAPSE_FROM} />
            ))}
          </ul>
        )}
      </section>
      {team.canRun && (
        // A chave muda quando nasce uma missão: o formulário volta recolhido, mesmo aberto à mão.
        <details key={team.missions.length} id="nova-missao" className="group min-w-0" open={query.abrir === "missao"} data-testid="new-mission">
          <FormToggle label={text.newMission} />
          <KeptForm errors={text.errors} label={text.newMission} className={`${cardClass()} mt-3`}>
            <Hidden action="create_mission" back={team.id} />
            <input type="hidden" name="equipe" value={team.id} />
            <TextFields max={1000} />
            <PersonSelect people={owners} label={text.ownerLabel} empty={text.choose} required />
            <KeptSubmit className={buttonClass("primary", "md")} pendingLabel={instance.activities.saving}>
              {text.createMission}
            </KeptSubmit>
          </KeptForm>
        </details>
      )}
      {isMember && <Colleagues team={team} me={user.id} />}
      <Link href={TASKS_PATH} className={`${textLinkClass()} self-center`}>
        {text.title}
      </Link>
    </PageShell>
  );
}
