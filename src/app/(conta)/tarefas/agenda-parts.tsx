// A agenda de "Minhas tarefas" (#719): as tarefas de equipe e as atividades em faixas de prazo, com a próxima ação à
// direita do cartão no computador e embaixo no celular. Funciona sem JavaScript.
import { instance } from "@config/instance";
import { isNationalPending, type Activity, type ListEntry } from "@/modules/activities";
import { dueAfterMission, dueBands, myActions, todayBr, type DueState, type MyTask } from "@/modules/team-work";
import { noticeClass } from "@/modules/ui";
import { ActivityCard, type MyLinks } from "./activity-parts";
import { dateBr, OverdueMark, OwnActions } from "./forms";

const text = instance.teamWork;
type Entry = ListEntry<MyTask>;

function activityState(activity: Activity): DueState {
  if (isNationalPending(activity)) return "pinned";
  if (activity.status !== "open" || activity.response === "approved" || activity.response === "refused") return "finished";
  if (activity.response === "delivered") return "delivered";
  return activity.required ? "open" : "optional";
}

function taskState(task: MyTask): DueState {
  if (task.status === "delivered") return "delivered";
  return task.status === "todo" || task.status === "doing" ? "open" : "finished";
}

const placeOf = (entry: Entry) => ({ dueOn: entry.item.dueOn, state: entry.kind === "task" ? taskState(entry.item) : activityState(entry.item) });

/** Fechado, "Não vou poder fazer" fica ao lado da próxima ação; aberto, ocupa a linha toda. */
const actionsClass = "flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 sm:max-w-md sm:justify-end [&_details:not([open])]:basis-auto [&_summary]:min-h-target";

function TaskCard({ task, userId }: Readonly<{ task: MyTask; userId: string }>) {
  const actions = myActions(task, userId);
  return (
    <li className="grid min-w-0 items-center gap-x-6 gap-y-2 rounded-card border border-line bg-surface p-4 shadow-card sm:grid-cols-[minmax(0,1fr)_auto]" data-testid="my-task">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="text-lg font-bold break-words">{task.title}</h3>
        <OverdueMark dueOn={task.dueOn} status={task.status} />
        <p className="text-base break-words text-ink-muted">
          {task.missionTitle} · {text.status[task.status]} · {text.dueOn.replace("{date}", dateBr(task.dueOn))}
        </p>
      </div>
      {actions.length > 0 && (
        <div className={actionsClass}>
          <OwnActions actions={actions} taskId={task.id} title={task.title} openItems={task.openItems} variant="primary" />
        </div>
      )}
      {dueAfterMission(task.dueOn, task.missionDueOn) && <p className={`${noticeClass("info")} sm:col-span-full`}>{text.lateForMission}</p>}
    </li>
  );
}

export function TaskAgenda({ list, userId, links }: Readonly<{ list: readonly Entry[]; userId: string; links: ReadonlyMap<string, MyLinks> }>) {
  return dueBands(list, placeOf, todayBr()).map((band) => {
    const title = text.bands[band.key].replace("{count}", String(band.items.length));
    const cards = (
      <ul className="flex min-w-0 flex-col gap-3">
        {band.items.map((entry) =>
          entry.kind === "activity" ? <ActivityCard key={entry.item.id} activity={entry.item} links={links.get(entry.item.id)} /> : <TaskCard key={entry.item.id} task={entry.item} userId={userId} />,
        )}
      </ul>
    );
    // O que já acabou fica recolhido: a lista começa pelo que falta fazer.
    if (band.key === "finished") {
      return (
        <details key={band.key} className="min-w-0" data-testid="band-finished">
          <summary className="flex min-h-target cursor-pointer items-center text-xl font-bold">{title}</summary>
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
}
