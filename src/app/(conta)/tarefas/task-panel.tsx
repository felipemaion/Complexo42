// O painel de uma tarefa na aba Tarefas (#719): situação, prazo, responsável, subitens e ajustes sem sair da lista. No
// computador fica à direita; no celular é a tela. Funciona sem JavaScript; quem pode mexer, o banco confere (R15).
import Link from "next/link";
import { instance } from "@config/instance";
import { dependencyControls, dueAfterMission, myActions, scheduleTasks, taskWorth, teamActions, todayBr, type TaskDetail } from "@/modules/team-work";
import { buttonClass, noticeClass, textLinkClass } from "@/modules/ui";
import { missionSchedulePath, taskAnchor, teamTaskPath } from "@/server/auth/routes";
import { Worth } from "../pontos/parts";
import { DueForm, ReassignForm, StartForm } from "./adjust-parts";
import { DependencyMarks, DependencyPanel } from "./dependency-parts";
import { ActionButton, dateBr, OverdueMark, OwnActions } from "./forms";
import { Checklist, ItemsEditor } from "./item-parts";
import { PanelFocus } from "./panel-focus";
import { placePath, type TaskPlace } from "./place";

const text = instance.teamWork;
const words = text.taskPanel;
const TITLE_ID = "painel-titulo";

function Fact({ label, isWide = false, children }: Readonly<{ label: string; isWide?: boolean; children: React.ReactNode }>) {
  return (
    <div className={`flex min-w-0 flex-col ${isWide ? "col-span-2" : ""}`}>
      <dt className="text-base text-ink-muted">{label}</dt>
      <dd className="text-base font-semibold break-words">{children}</dd>
    </div>
  );
}

function Detail({ detail: { team, mission, task }, me, back }: Readonly<{ detail: TaskDetail; me: string; back: TaskPlace }>) {
  const isOpen = mission.status === "open";
  const entry = scheduleTasks(mission.tasks, todayBr()).find((other) => other.task.id === task.id);
  const own = isOpen ? myActions(task, me).filter((action) => action !== "start" || (entry?.waitingOn.length ?? 0) === 0) : [];
  const actions = isOpen ? teamActions(task, me, team.canRun) : [];
  const itemsOpen = isOpen && (task.status === "todo" || task.status === "doing" || task.status === "delivered");
  const assignee = team.people.find((person) => person.id === task.assigneeId);
  return (
    <>
      <OverdueMark dueOn={task.dueOn} status={task.status} />
      <DependencyMarks task={task} entry={entry} tasks={mission.tasks} />
      {(own.length > 0 || actions.includes("approve")) && (
        <div className="flex min-w-0 flex-wrap gap-3">
          <OwnActions actions={own} taskId={task.id} title={task.title} back={back} openItems={task.items.filter((item) => !item.done).length} variant="primary" />
          {actions.includes("approve") && <ActionButton action="approve" target={task.id} back={back} label={text.approve} about={task.title} variant="primary" />}
          {actions.includes("return") && <ActionButton action="return" target={task.id} back={back} label={text.giveBack} about={task.title} />}
        </div>
      )}
      {task.description && <p className="text-base break-words whitespace-pre-line">{task.description}</p>}
      <dl className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-3">
        <Fact label={words.status}>{text.status[task.status]}</Fact>
        <Fact label={words.due}>{dateBr(task.dueOn)}</Fact>
        <Fact label={words.assignee}>{task.assigneeId === null ? text.noOne : (assignee?.name ?? text.unnamed)}</Fact>
        <Fact label={words.team}>{team.name}</Fact>
        <Fact label={words.mission} isWide>
          {mission.title}
        </Fact>
      </dl>
      <Worth points={taskWorth(task)} />
      {dueAfterMission(task.dueOn, mission.dueOn) && <p className={noticeClass("info")}>{text.lateForMission}</p>}
      <Checklist items={task.items} canMark={itemsOpen && (task.assigneeId === me || team.canRun)} back={back} />
      {actions.includes("reassign") && <ReassignForm task={task} back={back} members={team.people.filter((person) => person.isMember && person.id !== task.assigneeId)} />}
      {actions.includes("due") && (
        <>
          <DueForm task={task} back={back} />
          <details className="min-w-0" data-testid="more-adjust">
            <summary className="min-h-target cursor-pointer py-2 text-base font-semibold">{words.more}</summary>
            <div className="flex min-w-0 flex-col gap-4 pt-2">
              <StartForm task={task} back={back} />
              {itemsOpen && <ItemsEditor taskId={task.id} title={task.title} items={task.items} back={back} />}
              <ActionButton action="cancel" target={task.id} back={back} label={text.cancelTask} about={task.title} />
            </div>
          </details>
        </>
      )}
      <DependencyPanel task={task} tasks={mission.tasks} controls={dependencyControls(task, mission.tasks, me, team.canRun, isOpen)} back={back} />
      <div className="flex min-w-0 flex-wrap gap-x-4">
        <Link href={missionSchedulePath(team.id, mission.id)} className={textLinkClass()}>
          {text.missionPanel.schedule}
        </Link>
        <Link href={teamTaskPath(team.id, task.id)} className={textLinkClass()}>
          {words.openTeam}
        </Link>
      </div>
    </>
  );
}

/** `detail` nulo: a tarefa não existe mais ou a pessoa não a vê. `place`: a lista de onde se veio, sem a tarefa. */
export function TaskPanel({ detail, taskId, me, place }: Readonly<{ detail: TaskDetail | null; taskId: string; me: string; place: TaskPlace }>) {
  return (
    <section
      aria-labelledby={TITLE_ID}
      className="flex min-w-0 flex-col gap-4 rounded-card border border-line bg-surface p-5 shadow-card lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:self-start lg:overflow-y-auto"
      data-testid="task-panel"
    >
      <PanelFocus titleId={TITLE_ID} returnTo={taskAnchor(taskId)} />
      {/* Volta ao cartão de onde a pessoa saiu. */}
      <Link href={`${placePath(place)}#${taskAnchor(taskId)}`} className={`${buttonClass("secondary", "md")} w-fit lg:self-end`}>
        <span className="lg:hidden">
          <span aria-hidden="true">← </span>
          {words.back}
        </span>
        <span className="hidden lg:inline">
          {words.close}
          <span aria-hidden="true"> ×</span>
        </span>
      </Link>
      <h2 id={TITLE_ID} tabIndex={-1} className="text-2xl font-bold break-words focus:outline-none">
        {detail ? detail.task.title : words.missing}
      </h2>
      {detail && <Detail detail={detail} me={me} back={{ ...place, task: taskId }} />}
    </section>
  );
}
