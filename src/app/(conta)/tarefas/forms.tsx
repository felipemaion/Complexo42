// Peças das telas de tarefas (#431): botões e formulários que chamam `workAction`. Sem JavaScript no navegador.
import { instance } from "@config/instance";
import { counterValue, isOverdue, refusalReasons, workErrors, type MyAction } from "@/modules/team-work";
import { buttonClass, fieldClass, noticeClass, SubmitButton, type ButtonVariant } from "@/modules/ui";
import { workAction } from "./actions";
import type { Back } from "./place";

const text = instance.teamWork;

export const dateBr = (iso: string) => iso.split("-").toReversed().join("/");

export function Hidden({ action, target, back }: Readonly<{ action: string; target?: string; back?: Back }>) {
  const place = typeof back === "object" ? back : {};
  return (
    <>
      <input type="hidden" name="acao" value={action} />
      {target && <input type="hidden" name="alvo" value={target} />}
      {typeof back === "string" && <input type="hidden" name="volta" value={back} />}
      {place.run && <input type="hidden" name="vista" value="coordeno" />}
      {place.mission && <input type="hidden" name="filtro_missao" value={place.mission} />}
      {place.only && <input type="hidden" name="filtro_so" value={counterValue(place.only)} />}
      {place.shown && <input type="hidden" name="filtro_ver" value={place.shown} />}
      {place.task && <input type="hidden" name="filtro_tarefa" value={place.task} />}
    </>
  );
}

export function ActionButton({ action, target, back, label, about, variant = "secondary", children }: Readonly<{ action: string; target: string; back?: Back; label: string; about: string; variant?: ButtonVariant; children?: React.ReactNode }>) {
  return (
    <form action={workAction}>
      <Hidden action={action} target={target} back={back} />
      {children}
      <SubmitButton className={buttonClass(variant, "md")} pendingLabel={instance.activities.saving} name={`${label}: ${about}`}>
        {label}
      </SubmitButton>
    </form>
  );
}

export function Field({ label, children }: Readonly<{ label: string; children: React.ReactNode }>) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-base font-semibold">
      {label}
      {children}
    </label>
  );
}

export const inputClass = `${fieldClass()} w-full min-w-0 font-normal`;

/** Cartão da agenda: o texto à esquerda e a ação à direita no computador; com um formulário aberto, alinha pelo topo. */
export const agendaCardClass =
  "grid min-w-0 items-center gap-x-6 gap-y-2 rounded-card border border-line bg-surface p-4 shadow-card has-[details[open]]:items-start sm:grid-cols-[minmax(0,1fr)_auto]";
/** O cartão da tarefa aberta no painel. */
export const agendaOpenClass = "ring-2 ring-primary ring-inset";
/** Fechado, "Não vou poder fazer" fica ao lado da próxima ação; aberto, ocupa a linha toda. */
export const agendaActionsClass = "flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 sm:max-w-md sm:justify-end [&_details:not([open])]:basis-auto [&_summary]:min-h-target";

/** "Entregar" com subitem aberto: em destaque, tem cara de botão e abre a confirmação; aberto, o destaque passa a ela. */
const deliverSummary = `${buttonClass("primary", "md")} w-fit cursor-pointer list-none group-open:border-field group-open:bg-surface group-open:text-ink [&::-webkit-details-marker]:hidden`;

/** O que é do responsável: iniciar, entregar e recusar com motivo da lista fechada. */
export function OwnActions({ actions, taskId, title, back, openItems = 0, variant }: Readonly<{ actions: MyAction[]; taskId: string; title: string; back?: Back; openItems?: number; variant?: ButtonVariant }>) {
  return (
    <>
      {actions.includes("start") && <ActionButton action="start" target={taskId} back={back} label={text.start} about={title} variant={variant} />}
      {/* Com subitem aberto, entregar pede confirmação, sem bloquear (T4, ADR 0025 §1). */}
      {actions.includes("deliver") &&
        (openItems > 0 ? (
          <details className="group min-w-0 basis-full" data-testid="deliver-confirm">
            <summary className={variant === "primary" ? deliverSummary : "cursor-pointer py-2 text-base font-semibold"}>{text.deliver}</summary>
            <div className="flex flex-col gap-3 pt-2">
              <p className="text-base">{text.deliverOpenItems.replace("{count}", String(openItems))}</p>
              <ActionButton action="deliver" target={taskId} back={back} label={text.deliverAnyway} about={title} variant={variant} />
            </div>
          </details>
        ) : (
          <ActionButton action="deliver" target={taskId} back={back} label={text.deliver} about={title} variant={variant} />
        ))}
      {actions.includes("refuse") && (
        <details className="min-w-0 basis-full" data-testid="refuse">
          <summary className="cursor-pointer py-2 text-base font-semibold">{text.refuseTitle}</summary>
          <form action={workAction} className="flex flex-col gap-3 pt-2">
            <Hidden action="refuse" target={taskId} back={back} />
            <Field label={text.reasonLabel}>
              <select name="motivo" required defaultValue="" className={inputClass}>
                <option value="" disabled>
                  {text.choose}
                </option>
                {refusalReasons.map((reason) => (
                  <option key={reason} value={reason}>
                    {text.reasons[reason]}
                  </option>
                ))}
              </select>
            </Field>
            <SubmitButton className={buttonClass("secondary", "md")} pendingLabel={instance.activities.saving} name={`${text.refuse}: ${title}`}>
              {text.refuse}
            </SubmitButton>
          </form>
        </details>
      )}
    </>
  );
}

/** Aviso do resultado; `ok` e `erro` da URL só escolhem um texto fixo. */
export function Outcome({ ok, error }: Readonly<{ ok?: string; error?: string }>) {
  const failure = workErrors.find((key) => key === error);
  const done = Object.entries(text.done).find(([key]) => key === ok)?.[1];
  return (
    <>
      {failure && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[failure]}
        </p>
      )}
      {done && (
        <p role="status" className={noticeClass("success")}>
          {done}
        </p>
      )}
    </>
  );
}

/** A marca de vencida (A1): em texto, além da cor. */
export function OverdueMark({ dueOn, status }: Readonly<{ dueOn: string; status: string | null }>) {
  if (!isOverdue(dueOn, status)) return null;
  return <span className="self-start rounded-control border-2 border-danger bg-danger-soft px-2 text-base font-semibold text-ink">{instance.teamWork.overdue}</span>;
}
