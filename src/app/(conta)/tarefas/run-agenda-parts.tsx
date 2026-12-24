// "Coordeno" em agenda (#719): as tarefas de todas as equipes, com Aprovar e Devolver no cartão. Funciona sem
// JavaScript; quem pode decidir é o banco (R15).
import Link from "next/link";
import { instance } from "@config/instance";
import { canDecide, taskWorth, type RunAgenda, type RunTask, type TaskCounter } from "@/modules/team-work";
import { noticeClass } from "@/modules/ui";
import { teamTaskPath } from "@/server/auth/routes";
import { Worth } from "../pontos/parts";
import { ActionButton, agendaActionsClass, agendaCardClass, dateBr, OverdueMark } from "./forms";

const text = instance.teamWork;

export type RunLookup = Readonly<{ me: string; missionTitles: ReadonlyMap<string, string>; teamNames: ReadonlyMap<string, string>; people: ReadonlyMap<string, string | null>; only?: TaskCounter }>;

function RunCard({ task, me, missionTitles, teamNames, people, only }: RunLookup & Readonly<{ task: RunTask }>) {
  const assignee = task.assigneeId === null ? text.noOne : (people.get(task.assigneeId) ?? text.unnamed);
  return (
    <li className={agendaCardClass} data-testid="run-task">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="text-lg font-bold break-words">
          <Link href={teamTaskPath(task.teamId, task.id)} className="underline decoration-line underline-offset-4">
            {task.title}
          </Link>
        </h3>
        <OverdueMark dueOn={task.dueOn} status={task.status} />
        <p className="text-base break-words">
          {text.status[task.status as keyof typeof text.status]} · {assignee} · <span className="whitespace-nowrap">{text.dueOn.replace("{date}", dateBr(task.dueOn))}</span>
        </p>
        <p className="text-base break-words text-ink-muted">
          {missionTitles.get(task.missionId)} · {teamNames.get(task.teamId)}
        </p>
        <Worth points={taskWorth(task)} />
      </div>
      {canDecide(task, me) && (
        <div className={agendaActionsClass}>
          {(["approve", "return"] as const).map((action) => (
            <ActionButton key={action} action={action} target={task.id} only={only} label={action === "approve" ? text.approve : text.giveBack} about={task.title} variant={action === "approve" ? "primary" : "secondary"}>
              <input type="hidden" name="vista" value="coordeno" />
            </ActionButton>
          ))}
        </div>
      )}
    </li>
  );
}

export function RunTaskAgenda({ agenda, ...lookup }: RunLookup & Readonly<{ agenda: RunAgenda }>) {
  if (agenda.total === 0) return <p className="text-lg text-ink-muted">{lookup.only ? text.counters.empty : text.runAgenda.empty}</p>;
  return (
    <>
      {agenda.shown < agenda.total && <p className={noticeClass("info")}>{text.runAgenda.cut.replace("{shown}", String(agenda.shown)).replace("{total}", String(agenda.total))}</p>}
      {agenda.bands.map((band) => (
        <section key={band.key} aria-labelledby={`faixa-${band.key}`} className="flex min-w-0 flex-col gap-3" data-testid={`run-band-${band.key}`}>
          <h2 id={`faixa-${band.key}`} className="border-b-2 border-line pb-2 text-xl font-bold">
            {(band.key === "pinned" ? text.runAgenda.toApprove : text.bands[band.key]).replace("{count}", String(band.total))}
          </h2>
          <ul className="flex min-w-0 flex-col gap-3">
            {band.items.map((task) => (
              <RunCard key={task.id} task={task} {...lookup} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
