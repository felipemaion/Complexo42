import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { readActivityQueue, readActivityTargets, readManagedActivities } from "@/modules/activities";
import { sessionHouseClient } from "@/modules/houses";
import { isUuid } from "@/modules/teams";
import { decryptField } from "@/server/crypto";
import { ACTIVITIES_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, noticeClass, PageShell, SubmitButton, textLinkClass } from "@/modules/ui";
import { activityAction } from "../../../tarefas/activity-actions";
import { ActivityButton, ActivityOutcome, OriginBadge } from "../../../tarefas/activity-parts";
import { dateBr, Field, inputClass } from "../../../tarefas/forms";

export const metadata: Metadata = { title: instance.activities.title };

const text = instance.activities;

type Props = Readonly<{ params: Promise<{ id: string }>; searchParams: Promise<{ erro?: string; ok?: string }> }>;

// Uma atividade para quem cuida dela ou aprova respostas (#527): a fila, o prazo e o encerramento. Fora disso, 404.
export default async function ActivityPage({ params, searchParams }: Props) {
  await requireUserClient();
  const [{ id }, query, client] = await Promise.all([params, searchParams, sessionHouseClient()]);
  if (!client || !isUuid(id)) notFound();
  // A guarda vem antes das leituras caras (#639).
  const targets = await readActivityTargets(client);
  if (targets?.length === 0) notFound();
  const [found, queue] = targets === null ? [null, null] : await Promise.all([readManagedActivities(client, id), readActivityQueue(client, id, decryptField)]);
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
              const reason = Object.entries(instance.teamWork.reasons).find(([key]) => key === response.refusalReason)?.[1];
              return (
                <li key={response.personId} className={`${cardClass()} min-w-0`} data-testid="activity-response">
                  <h3 className="text-lg font-bold break-words">{name}</h3>
                  <p className="text-base text-ink-muted">
                    {text.responses[response.status]}
                    {reason ? ` · ${reason}` : ""}
                  </p>
                  {(response.canApprove || response.canReturn) && (
                    <div className="flex flex-wrap gap-3">
                      {response.canApprove && <ActivityButton action="approve" activityId={activity.id} person={response.personId} back={activity.id} label={text.approve} about={name} variant="primary" />}
                      {response.canReturn && <ActivityButton action="return" activityId={activity.id} person={response.personId} back={activity.id} label={text.giveBack} about={name} />}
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
