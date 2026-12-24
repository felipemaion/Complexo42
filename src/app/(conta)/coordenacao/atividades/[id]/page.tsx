import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { readActivityLinkNetworks, readActivityQueue, readActivityStaff, readManagedActivities, readResponseLinks } from "@/modules/activities";
import { sessionHouseClient } from "@/modules/houses";
import { isUuid } from "@/modules/teams";
import { decryptField } from "@/server/crypto";
import { ACTIVITIES_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, noticeClass, PageShell, SubmitButton, textLinkClass } from "@/modules/ui";
import { activityAction } from "../../../tarefas/activity-actions";
import { ActivityButton, ActivityOutcome, networkLabel, OriginBadge } from "../../../tarefas/activity-parts";
import { PointsField, Worth } from "../../../pontos/parts";
import { dateBr, Field, inputClass } from "../../../tarefas/forms";
import { ViewLinksLink } from "./view-links";

export const metadata: Metadata = { title: instance.activities.title };

const text = instance.activities;

type Props = Readonly<{ params: Promise<{ id: string }>; searchParams: Promise<{ erro?: string; ok?: string; links?: string }> }>;
const linkText = instance.linkChecks.text;

/**
 * Os links de uma entrega (#742, ADR 0027 §4), lidos só quando o líder pede: cada leitura fica registrada para a pessoa
 * e conta no limite por hora. Lado a lado, com a rede escrita; cada um abre em nova aba, sem o app buscar nada.
 */
async function ResponseLinks({ client, activityId, personId, name, networks }: Readonly<{
  client: Parameters<typeof readResponseLinks>[0]; activityId: string; personId: string; name: string; networks: readonly string[];
}>) {
  const read = await readResponseLinks(client, activityId, personId);
  if (!read.ok) {
    return (
      <p role="alert" className={noticeClass("error")}>
        {read.error === "limit" ? linkText.limit : linkText.readFailed}
      </p>
    );
  }
  const byNetwork = new Map(read.links.map((link) => [link.network, link.url]));
  return (
    <section aria-label={linkText.linksOf.replace("{name}", name)} className="flex flex-col gap-2">
      <p className="text-base">{linkText.checkHint}</p>
      <ul className="grid gap-2 sm:grid-cols-2" data-testid="response-links">
        {networks.map((network) => {
          const url = byNetwork.get(network);
          return (
            <li key={network} className="flex min-w-0 flex-col rounded-control border-2 border-line p-3">
              <span className="text-base font-semibold">{networkLabel(network)}</span>
              {url ? (
                <a href={url} target="_blank" rel="noopener noreferrer" className="block min-h-target py-2 text-lg break-all text-link no-underline">
                  <span className="underline underline-offset-4">{url}</span>
                  <span className="block text-base break-normal text-ink-muted">{linkText.opensNewTab}</span>
                </a>
              ) : (
                <span className="text-base text-ink-muted">{url === null ? linkText.unreadable : linkText.missing}</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// Uma atividade para quem cuida dela ou aprova respostas (#527): a fila, o prazo e o encerramento. Fora disso, 404.
export default async function ActivityPage({ params, searchParams }: Props) {
  await requireUserClient();
  const [{ id }, query, client] = await Promise.all([params, searchParams, sessionHouseClient()]);
  if (!client || !isUuid(id)) notFound();
  // A guarda vem antes das leituras caras (#639).
  const staff = await readActivityStaff(client);
  if (staff === false) notFound();
  const [found, queue, networks] =
    staff === null ? [null, null, []] : await Promise.all([readManagedActivities(client, id), readActivityQueue(client, id, decryptField), readActivityLinkNetworks(client, id)]);
  if (found?.length === 0) notFound();
  const activity = found?.[0];
  const back = (
    <Link href={ACTIVITIES_PATH} className={`${textLinkClass()} self-center`}>
      {text.back}
    </Link>
  );
  if (!activity || queue === null) {
    return (
      <PageShell width="form">
        <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
        <p role="alert" className={noticeClass("error")}>
          {text.errors.load}
        </p>
        {back}
      </PageShell>
    );
  }
  const open = activity.status === "open";
  return (
    <PageShell width="form">
      <OriginBadge origin={activity.origin} />
      <h1 className="text-3xl font-bold break-words sm:text-4xl">{activity.title}</h1>
      <p className="text-lg text-ink-muted">
        {activity.unitName} · {text.statuses[activity.status]} · {instance.teamWork.dueOn.replace("{date}", dateBr(activity.dueOn))}
      </p>
      <Worth points={activity.points} />
      {activity.description && <p className="text-lg break-words whitespace-pre-line">{activity.description}</p>}
      <ActivityOutcome ok={query.ok} error={query.erro} />
      <section aria-labelledby="queue" className="flex flex-col gap-3">
        <h2 id="queue" className="text-xl font-bold">
          {text.queueTitle}
        </h2>
        <p className="text-lg">
          <strong>{text.waiting.replace("{count}", String(activity.delivered))}</strong> · {text.approvedCount.replace("{count}", String(activity.approved))}
        </p>
        {queue.length === 0 ? (
          <p className="text-lg text-ink-muted">{text.queueEmpty}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {queue.map((response) => {
              const name = response.name ?? text.unnamed;
              // Os links só para quem confirma, na entrega que espera a conferência, e só quando o líder pede (#742).
              const linksHere = networks.length > 0 && response.status === "delivered" && response.canApprove;
              const showing = linksHere && query.links === response.personId;
              const reason = Object.entries(instance.teamWork.reasons).find(([key]) => key === response.refusalReason)?.[1];
              return (
                <li key={response.personId} id={`pessoa-${response.personId}`} className={`${cardClass()} min-w-0`} data-testid="activity-response">
                  <h3 className="text-lg font-bold break-words">{name}</h3>
                  <p className="text-base text-ink-muted">
                    {text.responses[response.status]}
                    {reason ? ` · ${reason}` : ""}
                  </p>
                  {linksHere && !showing && (
                    <div className="flex flex-col gap-1">
                      <ViewLinksLink activityId={activity.id} personId={response.personId} name={name} label={linkText.viewLinks} />
                      <p className="text-base text-ink-muted">{linkText.viewHint}</p>
                    </div>
                  )}
                  {showing && <ResponseLinks client={client} activityId={activity.id} personId={response.personId} name={name} networks={networks} />}
                  {(response.canApprove || response.canReturn) && (
                    <div className="flex flex-wrap gap-3">
                      {response.canApprove && <ActivityButton action="approve" activityId={activity.id} person={response.personId} back={activity.id} label={text.approve} about={name} variant="primary" />}
                      {response.canReturn && networks.length === 0 && <ActivityButton action="return" activityId={activity.id} person={response.personId} back={activity.id} label={text.giveBack} about={name} />}
                      {response.canReturn && networks.length > 0 && (
                        <form action={activityAction} className="flex min-w-0 basis-full flex-col gap-3 sm:basis-auto sm:flex-row sm:items-end">
                          <input type="hidden" name="acao" value="return" />
                          <input type="hidden" name="atividade" value={activity.id} />
                          <input type="hidden" name="pessoa" value={response.personId} />
                          <input type="hidden" name="volta" value={activity.id} />
                          <Field label={linkText.reasonLabel}>
                            <select name="motivo" required defaultValue="" className={inputClass}>
                              <option value="" disabled>
                                {instance.teamWork.choose}
                              </option>
                              {instance.linkChecks.returnReasons.map((reason) => (
                                <option key={reason} value={reason}>
                                  {Object.entries(linkText.reasons).find(([key]) => key === reason)?.[1] ?? reason}
                                </option>
                              ))}
                            </select>
                          </Field>
                          <SubmitButton className={buttonClass("secondary", "md")} pendingLabel={text.saving} name={`${linkText.giveBack}: ${name}`}>
                            {linkText.giveBack}
                          </SubmitButton>
                        </form>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {activity.canManage && activity.status !== "cancelled" && (
        <section aria-labelledby="manage" className={cardClass()}>
          <h2 id="manage" className="text-xl font-bold">
            {text.manageTitle}
          </h2>
          {open && (
            <form action={activityAction} className="flex flex-col gap-3">
              <input type="hidden" name="acao" value="due" />
              <input type="hidden" name="atividade" value={activity.id} />
              <input type="hidden" name="volta" value={activity.id} />
              <Field label={text.dueLabel}>
                <input type="date" name="prazo" required defaultValue={activity.dueOn} className={inputClass} />
              </Field>
              <SubmitButton className={buttonClass("secondary", "md")} pendingLabel={text.saving}>
                {text.changeDue}
              </SubmitButton>
            </form>
          )}
          {open &&
            (activity.pointsEditable ? (
              <form action={activityAction} className="flex flex-col gap-3">
                <input type="hidden" name="acao" value="points" />
                <input type="hidden" name="atividade" value={activity.id} />
                <input type="hidden" name="volta" value={activity.id} />
                <PointsField id="points-hint" value={activity.points} />
                <SubmitButton className={buttonClass("secondary", "md")} pendingLabel={text.saving}>
                  {instance.points.field.change}
                </SubmitButton>
              </form>
            ) : (
              <p className="text-base text-ink-muted">{instance.points.field.fixed}</p>
            ))}
          {open && (
            <details>
              <summary className="min-h-target cursor-pointer py-2 text-base font-semibold">{text.close}</summary>
              <p className="pb-3 text-lg">{text.closeHint}</p>
              <ActivityButton action="close" activityId={activity.id} back={activity.id} label={text.close} about={activity.title} />
            </details>
          )}
          <details>
            <summary className="min-h-target cursor-pointer py-2 text-base font-semibold">{text.cancel}</summary>
            <p className="pb-3 text-lg">{text.cancelHint}</p>
            <ActivityButton action="cancel" activityId={activity.id} back={activity.id} label={text.cancel} about={activity.title} variant="danger" />
          </details>
        </section>
      )}
      {back}
    </PageShell>
  );
}
