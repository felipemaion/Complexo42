import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { COORDINATION_PATH } from "@/modules/access";
import { activityDescriptionMaxLength, activityTitleMaxLength, readActivityBadges, readActivityStaff, readActivityTargets, readHousePeople, readManagedActivities, type ActivityTarget } from "@/modules/activities";
import { sessionHouseClient } from "@/modules/houses";
import { decryptField } from "@/server/crypto";
import { activityPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, CreateDetails, noticeClass, PageShell, SubmitButton, textLinkClass } from "@/modules/ui";
import { activityAction } from "../../tarefas/activity-actions";
import { ActivityOutcome, OriginBadge } from "../../tarefas/activity-parts";
import { PointsField, Worth } from "../../pontos/parts";
import { dateBr, Field, inputClass } from "../../tarefas/forms";

export const metadata: Metadata = { title: instance.activities.title };

const text = instance.activities;
const houseName = (key: string) => instance.houses.find((house) => house.id === key)?.name ?? key;

function targetLabel(target: ActivityTarget): string {
  if (target.house) return text.targetHouse.replace("{house}", houseName(target.house)).replace("{unit}", () => target.unitName);
  return target.origin === "national" ? text.targetNational : text.targetState.replace("{unit}", () => target.unitName);
}

// Publicar e acompanhar atividades (#527, ADR 0021). Quem não publica nem aprova em lugar nenhum recebe 404; conforto, não segurança
// (R15): cada função do banco confere o escopo.
export default async function ActivitiesPage({ searchParams }: Readonly<{ searchParams: Promise<{ erro?: string; ok?: string }> }>) {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const [staff, query] = await Promise.all([readActivityStaff(client), searchParams]);
  // A guarda vem antes da lista, que é cara (#639). Sem conseguir conferir, não roda.
  if (staff === false) notFound();
  const [targets, activities] = staff === null ? [null, null] : await Promise.all([readActivityTargets(client), readManagedActivities(client)]);
  const badges = targets?.length ? await readActivityBadges(client) : [];
  const houses = await Promise.all(
    (targets ?? [])
      .filter((target) => target.house !== null)
      .map(async (target) => ({ target, people: await readHousePeople(client, target.unitId, target.house!, decryptField) })),
  );
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      <ActivityOutcome ok={query.ok} error={query.erro} />
      {(targets === null || activities === null) && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors.load}
        </p>
      )}
      {activities !== null && (
        <section aria-labelledby="activity-list" className="flex flex-col gap-3">
          <h2 id="activity-list" className="text-xl font-bold">
            {text.listTitle}
          </h2>
          {activities.length === 0 ? (
            <p className="text-lg text-ink-muted">{text.listEmpty}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {activities.map((activity) => (
                <li key={activity.id} className={`${cardClass()} min-w-0`} data-testid="managed-activity">
                  <OriginBadge origin={activity.origin} />
                  <h3 className="text-lg font-bold break-words">{activity.title}</h3>
                  <p className="text-base break-words text-ink-muted">
                    {activity.house ? `${houseName(activity.house)} · ` : ""}
                    {activity.unitName} · {text.statuses[activity.status]} · {instance.teamWork.dueOn.replace("{date}", dateBr(activity.dueOn))}
                  </p>
                  <Worth points={activity.points} />
                  <p className="text-lg">
                    <strong>{text.waiting.replace("{count}", String(activity.delivered))}</strong> · {text.approvedCount.replace("{count}", String(activity.approved))}
                  </p>
                  <Link href={activityPath(activity.id)} className={buttonClass("secondary", "md")} aria-label={`${text.open}: ${activity.title}`}>
                    {text.open}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {targets !== null && targets.length > 0 && (
        <CreateDetails key={activities?.[0]?.id ?? ""} label={text.createToggle} closeLabel={instance.teamWork.closeForm} open={Boolean(query.erro)}>
          <form action={activityAction} className={cardClass()} id="new-activity" aria-label={text.publishTitle}>
            <input type="hidden" name="acao" value="publish" />
            <input type="hidden" name="volta" value="lista" />
            <Field label={text.targetLabel}>
              <select name="alvo" required className={inputClass}>
                {targets.map((target) => (
                  <option key={`${target.unitId}|${target.house ?? ""}`} value={`${target.unitId}|${target.house ?? ""}`}>
                    {targetLabel(target)}
                  </option>
                ))}
              </select>
            </Field>
            {houses.length > 0 && (
              <div className="flex flex-col gap-1">
                <Field label={text.personLabel}>
                  <select name="pessoa" defaultValue="" className={inputClass} aria-describedby="person-hint">
                    <option value="">{text.personAll}</option>
                    {houses.map(({ target, people }) => (
                      <optgroup key={`${target.unitId}|${target.house}`} label={targetLabel(target)}>
                        {(people ?? []).map((person) => (
                          <option key={person.id} value={person.id}>
                            {person.name ?? text.unnamed}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </Field>
                <p id="person-hint" className="text-base text-ink-muted">
                  {text.personHint}
                </p>
              </div>
            )}
            <Field label={text.titleLabel}>
              <input name="titulo" required minLength={3} maxLength={activityTitleMaxLength} className={inputClass} />
            </Field>
            <Field label={text.descriptionLabel}>
              <textarea name="descricao" rows={3} maxLength={activityDescriptionMaxLength} className={inputClass} aria-describedby="no-personal-data" />
            </Field>
            <p id="no-personal-data" className="text-base text-ink-muted">
              {text.noPersonalData}
            </p>
            <Field label={text.dueLabel}>
              <input type="date" name="prazo" required className={inputClass} />
            </Field>
            <PointsField id="points-hint" value={instance.points.activityDefault} />
            {badges.length > 0 && (
              <div className="flex flex-col gap-1">
                <Field label={text.badgeLabel}>
                  <select name="medalha" defaultValue="" className={inputClass} aria-describedby="badge-hint">
                    <option value="">{text.badgeNone}</option>
                    {badges.map((badge) => (
                      <option key={badge.id} value={badge.id}>
                        {badge.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <p id="badge-hint" className="text-base text-ink-muted">
                  {text.badgeHint}
                </p>
              </div>
            )}
            {houses.length > 0 && (
              // Os links das redes (#742, ADR 0027 §1): só na atividade de uma casa; o servidor recusa no alvo sem casa.
              <fieldset className="flex flex-col gap-2" aria-describedby="links-hint">
                <legend className="text-base font-semibold">{instance.linkChecks.text.requestLegend}</legend>
                <p id="links-hint" className="text-base text-ink-muted">
                  {instance.linkChecks.text.requestHint}
                </p>
                <div className="flex flex-wrap gap-x-6 gap-y-1">
                  {instance.linkChecks.networks.map((network) => (
                    <label key={network.key} className="inline-flex min-h-11 items-center gap-2 text-lg">
                      <input type="checkbox" name="rede" value={network.key} className="size-6 accent-primary" />
                      {network.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <SubmitButton className={buttonClass("primary", "lg")} pendingLabel={text.saving}>
              {text.publish}
            </SubmitButton>
          </form>
        </CreateDetails>
      )}
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.backLink}
      </Link>
    </PageShell>
  );
}
