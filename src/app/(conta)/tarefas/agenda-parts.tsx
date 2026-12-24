// A agenda de "Minhas tarefas" (#719): as tarefas de equipe e as atividades em faixas de prazo, com a próxima ação à
// direita do cartão no computador e embaixo no celular. Funciona sem JavaScript.
import Link from "next/link";
import { instance } from "@config/instance";
import { activityDueState, type ListEntry } from "@/modules/activities";
import { dueAfterMission, dueBands, myActions, taskWorth, todayBr, type Countable, type DueState, type MyTask } from "@/modules/team-work";
import { noticeClass } from "@/modules/ui";
import { taskAnchor } from "@/server/auth/routes";
import { ActivityCard, type MyLinks } from "./activity-parts";
import { Worth } from "../pontos/parts";
import { agendaActionsClass, agendaCardClass, agendaOpenClass, dateBr, OverdueMark, OwnActions } from "./forms";
import { placePath, type TaskPlace } from "./place";

const text = instance.teamWork;
type Entry = ListEntry<MyTask>;

function taskState(task: MyTask): DueState {
  if (task.status === "delivered") return "delivered";
  return task.status === "todo" || task.status === "doing" ? "open" : "finished";
}

const placeOf = (entry: Entry) => ({ dueOn: entry.item.dueOn, state: entry.kind === "task" ? taskState(entry.item) : activityDueState(entry.item) });

/** Para os contadores: a atividade da Nacional pendente fica no topo, mas também tem prazo; a optativa vence hoje, mas não atrasa. */
export function countableOf(entry: Entry): Countable {
  const { dueOn, state } = placeOf(entry);
  return { dueOn, isOpen: state === "open" || state === "pinned" || state === "optional", isOptional: state === "optional" };
}

function TaskCard({ task, userId, place }: Readonly<{ task: MyTask; userId: string; place: TaskPlace }>) {
  // Como no painel: enquanto espera outra, o banco recusa o início (#845).
  const actions = myActions(task, userId).filter((action) => action !== "start" || task.waitingOn.length === 0);
  return (
    <li id={taskAnchor(task.id)} className={`${agendaCardClass} ${place.task === task.id ? agendaOpenClass : ""}`} data-testid="my-task">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="text-lg font-bold break-words">
          <Link href={placePath({ ...place, task: task.id })} scroll={false} aria-current={place.task === task.id ? "true" : undefined} className="underline decoration-line underline-offset-4">
            {task.title}
          </Link>
        </h3>
        <OverdueMark dueOn={task.dueOn} status={task.status} />
        <p className="text-base break-words text-ink-muted">
          {task.missionTitle} · {text.status[task.status]} · <span className="whitespace-nowrap">{text.dueOn.replace("{date}", dateBr(task.dueOn))}</span>
        </p>
        <Worth points={taskWorth(task)} />
        {task.waitingOn.length > 0 && <p className="text-base break-words" data-testid="waiting-on">{text.waitingOn.replace("{titles}", () => task.waitingOn.join(", "))}</p>}
      </div>
      {actions.length > 0 && (
        <div className={agendaActionsClass}>
          <OwnActions actions={actions} taskId={task.id} title={task.title} back={place} openItems={task.openItems} variant="primary" />
        </div>
      )}
      {dueAfterMission(task.dueOn, task.missionDueOn) && <p className={`${noticeClass("info")} sm:col-span-full`}>{text.lateForMission}</p>}
    </li>
  );
}

/** `place`: a missão e o contador que filtram a lista, e a tarefa aberta. `isComplete`: a leitura das atividades deu certo. Sem ela, não dá para dizer que não há tarefas. */
export function TaskAgenda({ list, userId, links, isComplete, place }: Readonly<{ list: readonly Entry[]; userId: string; links: ReadonlyMap<string, MyLinks>; isComplete: boolean; place: TaskPlace }>) {
  const bands = dueBands(list, placeOf, todayBr());
  const sections = bands.map((band) => {
    const title = text.bands[band.key].replace("{count}", String(band.items.length));
    const cards = (
      <ul className="flex min-w-0 flex-col gap-3">
        {band.items.map((entry) =>
          entry.kind === "activity" ? <ActivityCard key={entry.item.id} activity={entry.item} links={links.get(entry.item.id)} /> : <TaskCard key={entry.item.id} task={entry.item} userId={userId} place={place} />,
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
      {isComplete && bands.every((band) => band.key === "finished") && <p className="text-lg text-ink-muted">{place.mission ? text.missionPanel.empty : text.mineEmpty}</p>}
      {sections}
    </>
  );
}
