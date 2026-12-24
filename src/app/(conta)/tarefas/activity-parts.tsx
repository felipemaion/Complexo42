// Peças das telas de atividades (#527): o cartão de quem recebe, os botões e o aviso do resultado.
import Link from "next/link";
import { instance } from "@config/instance";
import { HOUSE_PATH } from "@/server/auth/house-gate";
import { activityRefusalReasons, activitySteps, isNationalPending, profileLinksFor, readMyActivityLinks, type Activity, type LinksClient } from "@/modules/activities";
import { loadOwnProfile, type ProfileDbClient } from "@/modules/profiles";
import { buttonClass, noticeClass, SubmitButton, type ButtonVariant } from "@/modules/ui";
import { activityAction, activityLinksAction } from "./activity-actions";
import { Worth } from "../pontos/parts";
import { agendaActionsClass, agendaCardClass, dateBr, Field, inputClass, OverdueMark } from "./forms";
import { UseProfileLinks } from "./use-profile-links";

const text = instance.activities;
const linkText = instance.linkChecks.text;

/** O rótulo da rede pela chave da config. */
export function networkLabel(key: string): string {
  return instance.linkChecks.networks.find((n) => n.key === key)?.label ?? key;
}

/** O que a pessoa já tem para os links das redes (#742): o motivo da devolução, os links que mandou e os do perfil. */
export type MyLinks = { returnReason: string | null; links: Readonly<Record<string, string>>; profile: Readonly<Record<string, string>> };

/**
 * Para as atividades em andamento que pedem links: o que a pessoa já mandou e, para "Usar os do meu perfil", os links do
 * perfil que servem a cada rede pedida. O perfil só é lido quando há formulário a mostrar.
 */
export async function readMyLinks(
  client: LinksClient,
  profileClient: ProfileDbClient,
  userId: string,
  activities: readonly Activity[],
): Promise<Map<string, MyLinks>> {
  const pending = activities.filter((a) => a.linkNetworks.length > 0 && a.status === "open" && a.response === "doing");
  if (pending.length === 0) return new Map();
  const [own, rows] = await Promise.all([
    loadOwnProfile(profileClient, userId).catch(() => null),
    Promise.all(pending.map((a) => readMyActivityLinks(client, a.id, userId))),
  ]);
  return new Map(
    pending.map((a, index) => [
      a.id,
      {
        returnReason: rows[index]?.returnReason ?? null,
        links: rows[index]?.links ?? {},
        profile: profileLinksFor(own?.socialLinks ?? [], a.linkNetworks, instance.linkChecks.networks),
      },
    ]),
  );
}

/**
 * Os links das redes na própria atividade (ADR 0027 §7): um campo `https://` por rede pedida, com o rótulo da rede, e
 * "Usar os do meu perfil" quando o perfil tem link de alguma delas. Enviar grava os links e marca como feito.
 */
function LinksForm({ activity, mine }: Readonly<{ activity: Activity; mine: MyLinks | undefined }>) {
  const formId = `links-${activity.id}`;
  const reason = Object.entries(linkText.reasons).find(([key]) => key === mine?.returnReason)?.[1];
  const sent = new Map(Object.entries(mine?.links ?? {}));
  const fromProfile = mine?.profile ?? {};
  return (
    <section aria-labelledby={`${formId}-title`} className="flex min-w-0 basis-full flex-col gap-3">
      <h4 id={`${formId}-title`} className="text-lg font-bold">
        {linkText.sentTitle}
      </h4>
      {reason && <p className={noticeClass("info")}>{linkText.returned.replace("{reason}", reason)}</p>}
      <p id={`${formId}-hint`} className="text-base text-ink-muted">
        {linkText.fieldHint}
      </p>
      {Object.keys(fromProfile).length > 0 && (
        <UseProfileLinks formId={formId} links={fromProfile} label={linkText.useProfile} done={linkText.useProfileDone} className={buttonClass("secondary", "md")} />
      )}
      <form action={activityLinksAction} id={formId} className="flex flex-col gap-3">
        <input type="hidden" name="atividade" value={activity.id} />
        {activity.linkNetworks.map((key) => (
          <Field key={key} label={networkLabel(key)}>
            <input
              id={`${formId}-${key}`}
              name={`link_${key}`}
              type="url"
              inputMode="url"
              required
              pattern="https://.*"
              maxLength={300}
              placeholder="https://"
              defaultValue={sent.get(key) ?? ""}
              aria-describedby={`${formId}-hint`}
              className={inputClass}
            />
          </Field>
        ))}
        <p className="text-base text-ink-muted">{linkText.sendHint}</p>
        <SubmitButton className={buttonClass("primary", "md")} pendingLabel={text.saving} name={`${linkText.send}: ${activity.title}`}>
          {linkText.send}
        </SubmitButton>
        {/* Salvar aos poucos (cinco redes no celular cansam): sem a validação de campo obrigatório do navegador. */}
        {activity.linkNetworks.length > 1 && (
          <div className="flex flex-col gap-1">
            <button type="submit" name="enviar" value="nao" formNoValidate className={`${buttonClass("secondary", "md")} self-start`} aria-label={`${linkText.save}: ${activity.title}`}>
              {linkText.save}
            </button>
            <p className="text-base text-ink-muted">{linkText.saveHint}</p>
          </div>
        )}
      </form>
    </section>
  );
}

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

export function ActivityCard({ activity, links, absent = false }: Readonly<{ activity: Activity; links?: MyLinks; absent?: boolean }>) {
  const steps = activitySteps(activity, absent);
  const asksLinks = activity.linkNetworks.length > 0;
  const isSent = activity.response === "delivered" || activity.response === "approved";
  const work = instance.teamWork;
  const highlight = isNationalPending(activity) ? " border-l-8 border-l-primary-ink" : "";
  return (
    <li className={`${agendaCardClass}${highlight}`} data-testid="my-activity">
      <div className="flex min-w-0 flex-col gap-2">
        <OriginBadge origin={activity.origin} course={activity.course ? (activity.required ? "required" : "optional") : null} />
        <h3 className="text-lg font-bold break-words">{activity.title}</h3>
        {/* O optativo (curso aberto de outra casa) não atrasa. */}
        {activity.status === "open" && activity.required && <OverdueMark dueOn={activity.dueOn} status={activity.response} />}
        <p className="text-base break-words text-ink-muted">
          {text.responses[activity.response ?? "todo"]} · <span className="whitespace-nowrap">{work.dueOn.replace("{date}", dateBr(activity.dueOn))}</span>
          {activity.individual ? ` · ${text.onlyYou}` : ""}
        </p>
        <Worth points={activity.points} badge={activity.badgeName} />
        {activity.description && <p className="text-lg break-words whitespace-pre-line">{activity.description}</p>}
        {absent && <p className={noticeClass("info")}>{instance.courses.attendance.mineAbsent}</p>}
        {activity.status === "closed" && <p className={noticeClass("info")}>{isSent ? text.closedHint : text.closedUnsent}</p>}
        {asksLinks && steps.includes("start") && (
          <p className="text-base break-words">{linkText.asked.replace("{networks}", activity.linkNetworks.map(networkLabel).join(", "))}</p>
        )}
      </div>
      {steps.length > 0 && (
        <div className={agendaActionsClass}>
          {steps.includes("start") && <ActivityButton action="start" activityId={activity.id} label={work.start} about={activity.title} variant="primary" />}
          {steps.includes("deliver") && !asksLinks && <ActivityButton action="deliver" activityId={activity.id} label={work.deliver} about={activity.title} variant="primary" />}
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
      )}
      {asksLinks && steps.includes("deliver") && (
        <div className="min-w-0 sm:col-span-full">
          <LinksForm activity={activity} mine={links} />
        </div>
      )}
    </li>
  );
}

const errorKeys = ["invalid", "forbidden", "failed", "links"] as const;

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
