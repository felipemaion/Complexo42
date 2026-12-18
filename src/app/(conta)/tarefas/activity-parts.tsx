// Peças das telas de atividades (#527): o cartão de quem recebe, os botões e o aviso do resultado.
import Link from "next/link";
import { instance } from "@config/instance";
import { HOUSE_PATH } from "@/server/auth/house-gate";
import { activityRefusalReasons, activitySteps, isNationalPending, type Activity } from "@/modules/activities";
import { buttonClass, cardClass, noticeClass, SubmitButton, type ButtonVariant } from "@/modules/ui";
import { activityAction } from "./activity-actions";
import { dateBr, Field, inputClass, OverdueMark } from "./forms";

const text = instance.activities;

/** Um comando de um toque: o nome para o leitor de tela inclui sobre o que ele age. */
export function ActivityButton({ action, activityId, person, back, label, about, variant = "secondary" }: Readonly<{
  action: string; activityId: string; person?: string; back?: string; label: string; about: string; variant?: ButtonVariant;
}>) {
  return (
    <form action={activityAction}>
      <input type="hidden" name="acao" value={action} />
      <input type="hidden" name="atividade" value={activityId} />
      {person && <input type="hidden" name="pessoa" value={person} />}
      {back && <input type="hidden" name="volta" value={back} />}
      <SubmitButton className={buttonClass(variant, "md")} pendingLabel={text.saving} name={`${label}: ${about}`}>
        {label}
      </SubmitButton>
    </form>
  );
}

/** A origem; o curso da casa (#740) diz se é da casa (obrigatório) ou aberto de outra casa (optativo). */
export function OriginBadge({ origin, course = null }: Readonly<{ origin: Activity["origin"]; course?: "required" | "optional" | null }>) {
  const strong = origin === "national" ? "border-primary-ink bg-primary text-on-primary" : "border-line bg-soft";
  const badge = `self-start rounded-control border-2 px-2 text-base font-semibold ${strong}`;
  // O curso se faz em Minha casa: o selo leva até lá.
  if (course) {
    return (
      <Link href={`${HOUSE_PATH}#cursos`} className={`${badge} inline-flex min-h-11 items-center underline underline-offset-4`}>
        {text.courseOrigins[course]}
      </Link>
    );
  }
  return <span className={badge}>{text.origins[origin]}</span>;
}

export function ActivityCard({ activity }: Readonly<{ activity: Activity }>) {
  const steps = activitySteps(activity);
  const work = instance.teamWork;
  const highlight = isNationalPending(activity) ? " border-l-8 border-l-primary-ink" : "";
  return (
    <li className={`${cardClass()} min-w-0${highlight}`} data-testid="my-activity">
      <OriginBadge origin={activity.origin} course={activity.course ? (activity.required ? "required" : "optional") : null} />
      <h2 className="text-lg font-bold break-words">{activity.title}</h2>
      {/* O optativo (curso aberto de outra casa) não atrasa. */}
      {activity.status === "open" && activity.required && <OverdueMark dueOn={activity.dueOn} status={activity.response} />}
      <p className="text-base break-words text-ink-muted">
        {text.responses[activity.response ?? "todo"]} · {work.dueOn.replace("{date}", dateBr(activity.dueOn))}
        {activity.individual ? ` · ${text.onlyYou}` : ""}
      </p>
      {activity.description && <p className="text-lg break-words whitespace-pre-line">{activity.description}</p>}
      {activity.status === "closed" && <p className={noticeClass("info")}>{text.closedHint}</p>}
      <div className="flex min-w-0 flex-wrap gap-3">
        {steps.includes("start") && <ActivityButton action="start" activityId={activity.id} label={work.start} about={activity.title} />}
        {steps.includes("deliver") && <ActivityButton action="deliver" activityId={activity.id} label={work.deliver} about={activity.title} />}
        {steps.includes("refuse") && (
          <details className="min-w-0 basis-full">
            <summary className="cursor-pointer py-2 text-base font-semibold">{work.refuseTitle}</summary>
            <form action={activityAction} className="flex flex-col gap-3 pt-2">
              <input type="hidden" name="acao" value="refuse" />
              <input type="hidden" name="atividade" value={activity.id} />
              <Field label={work.reasonLabel}>
                <select name="motivo" required defaultValue="" className={inputClass}>
                  <option value="" disabled>
                    {work.choose}
                  </option>
                  {activityRefusalReasons.map((reason) => (
                    <option key={reason} value={reason}>
                      {work.reasons[reason]}
                    </option>
                  ))}
                </select>
              </Field>
              <SubmitButton className={buttonClass("secondary", "md")} pendingLabel={text.saving} name={`${text.refuse}: ${activity.title}`}>
                {text.refuse}
              </SubmitButton>
            </form>
          </details>
        )}
      </div>
    </li>
  );
}

const errorKeys = ["invalid", "forbidden", "failed"] as const;

/** `ok` e `erro` da URL só escolhem um texto fixo. */
export function ActivityOutcome({ ok, error }: Readonly<{ ok?: string; error?: string }>) {
  const failure = errorKeys.find((key) => key === error);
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
