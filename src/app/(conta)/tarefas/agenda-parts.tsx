// A agenda de "Minhas tarefas" (#719): as tarefas de equipe e as atividades em faixas de prazo, com a próxima ação à
// direita do cartão no computador e embaixo no celular. Funciona sem JavaScript.
import { instance } from "@config/instance";
import { activityDueState, type ListEntry } from "@/modules/activities";
import { dueAfterMission, dueBands, myActions, taskWorth, todayBr, type Countable, type DueState, type MyTask, type TaskCounter } from "@/modules/team-work";
import { noticeClass } from "@/modules/ui";
import { ActivityCard, type MyLinks } from "./activity-parts";
import { Worth } from "../pontos/parts";
import { agendaActionsClass, agendaCardClass, dateBr, OverdueMark, OwnActions } from "./forms";

const text = instance.teamWork;
type Entry = ListEntry<MyTask>;

function taskState(task: MyTask): DueState {
  if (task.status === "delivered") return "delivered";
  return task.status === "todo" || task.status === "doing" ? "open" : "finished";
}

const placeOf = (entry: Entry) => ({ dueOn: entry.item.dueOn, state: entry.kind === "task" ? taskState(entry.item) : activityDueState(entry.item) });

/** Para os contadores: a atividade da Nacional pendente fica no topo, mas também tem prazo; a opcional não atrasa. */
export function countableOf(entry: Entry): Countable {
  const { dueOn, state } = placeOf(entry);
  return { dueOn, isOpen: state === "open" || state === "pinned" };
}

function TaskCard({ task, userId, mission, only }: Readonly<{ task: MyTask; userId: string; mission?: string; only?: TaskCounter }>) {
  const actions = myActions(task, userId);
  return (
    <li className={agendaCardClass} data-testid="my-task">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="text-lg font-bold break-words">{task.title}</h3>
        <OverdueMark dueOn={task.dueOn} status={task.status} />
        <p className="text-base break-words text-ink-muted">
          {task.missionTitle} · {text.status[task.status]} · <span className="whitespace-nowrap">{text.dueOn.replace("{date}", dateBr(task.dueOn))}</span>
        </p>
        <Worth points={taskWorth(task)} />
      </div>
      {actions.length > 0 && (
        <div className={agendaActionsClass}>
          <OwnActions actions={actions} taskId={task.id} title={task.title} mission={mission} only={only} openItems={task.openItems} variant="primary" />
        </div>
      )}
      {dueAfterMission(task.dueOn, task.missionDueOn) && <p className={`${noticeClass("info")} sm:col-span-full`}>{text.lateForMission}</p>}
    </li>
  );
}

/** `mission` e `only`: a missão e o contador que filtram a lista. `isComplete`: a leitura das atividades deu certo. Sem ela, não dá para dizer que não há tarefas. */
export function TaskAgenda({ list, userId, links, isComplete, mission, only }: Readonly<{ list: readonly Entry[]; userId: string; links: ReadonlyMap<string, MyLinks>; isComplete: boolean; mission?: string; only?: TaskCounter }>) {
  const bands = dueBands(list, placeOf, todayBr());
  const sections = bands.map((band) => {
    const title = text.bands[band.key].replace("{count}", String(band.items.length));
    const cards = (
      <ul className="flex min-w-0 flex-col gap-3">
        {band.items.map((entry) =>
          entry.kind === "activity" ? <ActivityCard key={entry.item.id} activity={entry.item} links={links.get(entry.item.id)} /> : <TaskCard key={entry.item.id} task={entry.item} userId={userId} mission={mission} only={only} />,
        )}
      </ul>
    );
    // O que já acabou fica recolhido: a lista começa pelo que falta fazer.
    if (band.key === "finished") {
      return (
        <details key={band.key} className="min-w-0" data-testid="band-finished">
          <summary className="min-h-target cursor-pointer py-2 text-xl font-bold">{title}</summary>
          <div className="pt-3">{cards}</div>
        </details>
      );
    }
    return (
      <section key={band.key} aria-labelledby={`faixa-${band.key}`} className="flex min-w-0 flex-col gap-3" data-testid={`band-${band.key}`}>
        <h2 id={`faixa-${band.key}`} className="border-b-2 border-line pb-2 text-xl font-bold">
          {title}
        </h2>
        {cards}
      </section>
    );
  });
  return (
    <>
      {isComplete && bands.every((band) => band.key === "finished") && <p className="text-lg text-ink-muted">{mission ? text.missionPanel.empty : text.mineEmpty}</p>}
      {sections}
    </>
  );
}
