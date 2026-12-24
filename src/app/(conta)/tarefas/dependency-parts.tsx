// Dependências na tela (ADR 0024 §4): o que a tarefa espera, o risco e a marca "Requer aprovação da entrega". Tudo em
// texto, além da cor. Os botões chamam `workAction`; quem pode é decidido pelo banco (R15). Sem JavaScript no navegador.
import { instance } from "@config/instance";
import { riskCause, todayBr, type DependencyControls, type PlannedTask, type ScheduledTask, type TeamTask } from "@/modules/team-work";
import { buttonClass, SubmitButton } from "@/modules/ui";
import { workAction } from "./actions";
import { ActionButton, dateBr, Field, Hidden, inputClass } from "./forms";
import type { Back } from "./place";

const text = instance.teamWork;
export const markClass = "self-start rounded-control border-2 px-2 text-base font-semibold text-ink";

/** O calendário de cada tarefa da missão, pelo id. */
export type ScheduleById = ReadonlyMap<string, ScheduledTask<TeamTask>>;

const titlesOf = (ids: readonly string[], tasks: readonly TeamTask[]) => ids.map((id) => tasks.find((t) => t.id === id)?.title ?? "").filter(Boolean).join(", ");

/** "Em risco" e a causa de cada anterior que ameaça o prazo. */
export function RiskMark({ entry, tasks }: Readonly<{ entry: ScheduledTask; tasks: readonly PlannedTask[] }>) {
  if (!entry.isAtRisk) return null;
  const today = todayBr();
  const reasons = entry.threatenedBy.flatMap((id) => {
    const before = tasks.find((task) => task.id === id);
    return before ? [text.atRiskReason[riskCause(before, today)].replace("{date}", dateBr(before.dueOn)).replace("{title}", () => before.title)] : [];
  });
  return (
    <p className="flex min-w-0 flex-col gap-1 text-base break-words" data-testid="at-risk">
      <span className={`${markClass} border-warning bg-warning-soft`}>{text.atRisk}</span>
      {text.atRiskDetail.replace("{reasons}", () => reasons.join("; "))}
    </p>
  );
}

/** "Requer aprovação da entrega", "Espera: …" e "Em risco" (com o porquê), cada um em texto. */
export function DependencyMarks({ task, entry, tasks }: Readonly<{ task: TeamTask; entry: ScheduledTask<TeamTask> | undefined; tasks: readonly TeamTask[] }>) {
  const waiting = entry ? titlesOf(entry.waitingOn, tasks) : "";
  return (
    <>
      {task.requiresApproval && <span className={`${markClass} border-line bg-surface`} data-testid="requires-approval">{text.requiresApprovalMark}</span>}
      {waiting && <p className="text-base break-words" data-testid="waiting-on">{text.waitingOn.replace("{titles}", () => waiting)}</p>}
      {entry && <RiskMark entry={entry} tasks={tasks} />}
    </>
  );
}

/** Ligar, desligar e mudar a marca. Só aparece para quem pode mexer em alguma coisa. */
export function DependencyPanel({ task, tasks, controls, back }: Readonly<{ task: TeamTask; tasks: readonly TeamTask[]; controls: DependencyControls; back: Back }>) {
  const { linkOptions, unlinkable, canToggleApproval } = controls;
  if (linkOptions.length === 0 && unlinkable.length === 0 && !canToggleApproval) return null;
  const waitsOn = tasks.filter((t) => task.dependsOn.includes(t.id));
  return (
    <details className="min-w-0 basis-full" data-testid="dependencies">
      <summary className="cursor-pointer py-2 text-base font-semibold">
        {text.dependenciesTitle}
        <span className="sr-only">: {task.title}</span>
      </summary>
      <div className="flex min-w-0 flex-col gap-3 pt-2">
        <h5 className="text-base font-bold">{text.predecessorsTitle}</h5>
        {waitsOn.length === 0 ? (
          <p className="text-base text-ink-muted">{text.noPredecessors}</p>
        ) : (
          <ul className="flex min-w-0 flex-col gap-2">
            {waitsOn.map((before) => (
              <li key={before.id} className="flex min-w-0 flex-wrap items-center gap-3">
                <span className="text-base break-words">{before.title}</span>
                {unlinkable.some((t) => t.id === before.id) && (
                  <ActionButton action="unlink" target={task.id} back={back} label={text.unlink} about={`${before.title} → ${task.title}`}>
                    <input type="hidden" name="anterior" value={before.id} />
                  </ActionButton>
                )}
              </li>
            ))}
          </ul>
        )}
        {linkOptions.length > 0 && (
          <form action={workAction} className="flex min-w-0 flex-col gap-3">
            <Hidden action="link" target={task.id} back={back} />
            <Field label={text.linkLabel}>
              <select name="anterior" required defaultValue="" className={inputClass}>
                <option value="" disabled>
                  {text.linkChoose}
                </option>
                {linkOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.title}
                  </option>
                ))}
              </select>
            </Field>
            <SubmitButton className={`${buttonClass("secondary", "md")} self-start`} pendingLabel={instance.activities.saving} name={`${text.link}: ${task.title}`}>
              {text.link}
            </SubmitButton>
          </form>
        )}
        {canToggleApproval && (
          <ActionButton action="approval" target={task.id} back={back} label={task.requiresApproval ? text.approvalOff : text.approvalOn} about={task.title}>
            <input type="hidden" name="valor" value={task.requiresApproval ? "0" : "1"} />
          </ActionButton>
        )}
      </div>
    </details>
  );
}

/** A caixa "Requer aprovação da entrega" do formulário de criar tarefa (P1), com a explicação ligada a ela. */
export function RequiresApprovalField({ id, checked }: Readonly<{ id: string; checked?: boolean }>) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className="flex min-w-0 items-start gap-2 text-base font-semibold">
        <input type="checkbox" name="aprovacao" defaultChecked={checked} className="mt-1 size-5 shrink-0" aria-describedby={`${id}-hint`} />
        {text.requiresApprovalLabel}
      </label>
      <p id={`${id}-hint`} className="text-base text-ink-muted">
        {text.requiresApprovalHint}
      </p>
    </div>
  );
}
