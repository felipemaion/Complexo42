import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { COORDINATION_PATH, readCoordinationMenu } from "@/modules/access";
import { sessionHouseClient } from "@/modules/houses";
import { readMyRelocationRequests, readRelocationsToDecide, RELOCATION_REQUEST_FIELDS, relocationHref, relocationRequestDone, relocationRequestErrors } from "@/modules/regions";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { buttonClass, cardClass, noticeClass, PageShell, SubmitButton, textLinkClass } from "@/modules/ui";
import { cancelRelocationAction, refuseRelocationAction } from "./actions";

const text = instance.relocationRequest;

export const metadata: Metadata = { title: text.listTitle, robots: { index: false, follow: false } };

const day = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Sao_Paulo" });
const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, value), template);

// Pedidos de remanejamento (#753, ADR 0028 §7): os que esperam a decisão de quem abre e os que ele fez. O banco recorta as
// duas listas; quem não é gestor recebe 404.
export default async function RelocationRequestsPage({ searchParams }: Readonly<{ searchParams: Promise<Record<string, string | string[] | undefined>> }>) {
  const { user, client: authClient } = await requireUserClient();
  if (!(await readCoordinationMenu(authClient, user.id)).waitlist) notFound();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const query = await searchParams;
  const [toDecide, mine] = await Promise.all([readRelocationsToDecide(client, decryptField), readMyRelocationRequests(client, decryptField)]);
  const done = relocationRequestDone.find((code) => code === query.feito) ?? null;
  const error = relocationRequestErrors.find((code) => code === query.erro) ?? null;
  // Quem só pede não tem o que decidir: a lista vazia de decisões some para ele.
  const showToDecide = toDecide === null || toDecide.length > 0 || !mine?.length;

  return (
    <PageShell width="wide">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.listTitle}</h1>
      {done && (
        <p role="status" className={noticeClass("success")} data-testid="relocation-request-done">
          {text.done[done]}
        </p>
      )}
      {error && (
        <p role="alert" className={noticeClass("error")} data-testid="relocation-request-error">
          {text.errors[error]}
        </p>
      )}
      {showToDecide && (
        <section aria-labelledby="to-decide" className="flex flex-col gap-3" data-testid="relocations-to-decide">
          <h2 id="to-decide" className="text-xl font-bold">
            {text.toDecideTitle}
          </h2>
          {toDecide === null ? (
            <p role="alert" className={noticeClass("error")}>
              {text.loadFailed}
            </p>
          ) : toDecide.length === 0 ? (
            <p className="text-lg text-ink-muted">{text.toDecideEmpty}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {toDecide.map((item) => {
                const name = item.name ?? text.unnamed;
                return (
                  <li key={item.id} className={cardClass()} data-testid="relocation-to-decide">
                    <p className="text-lg font-bold break-words">{name}</p>
                    <p className="text-lg break-words">{fill(text.route, { from: item.from, to: item.to })}</p>
                    <p className="text-lg break-words">{fill(text.reasonLine, { reason: item.note ?? text.reasons[item.reason] })}</p>
                    <p className="text-base break-words text-ink-muted">
                      {fill(text.requestedBy, { name: item.requester ?? text.unnamed, date: day.format(new Date(item.createdAt)), until: day.format(new Date(item.expiresAt)) })}
                    </p>
                    <div className="flex flex-wrap gap-3">
                      <Link href={relocationHref(item.personId, { request: item.id })} prefetch={false} className={buttonClass("primary")} aria-label={`${text.review}: ${name}`}>
                        {text.review}
                      </Link>
                      <form action={refuseRelocationAction}>
                        <input type="hidden" name={RELOCATION_REQUEST_FIELDS.request} value={item.id} />
                        <SubmitButton className={buttonClass("secondary")} pendingLabel={text.saving} aria-label={`${text.refuse}: ${name}`}>
                          {text.refuse}
                        </SubmitButton>
                      </form>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
      {(mine === null || mine.length > 0) && (
        <section aria-labelledby="mine" className="flex flex-col gap-3" data-testid="my-relocation-requests">
          <h2 id="mine" className="text-xl font-bold">
            {text.mineTitle}
          </h2>
          {mine === null ? (
            <p role="alert" className={noticeClass("error")}>
              {text.loadFailed}
            </p>
          ) : (
            <>
              <p className="text-base text-ink-muted">{text.mineHint}</p>
              <ul className="flex flex-col gap-3">
                {mine.map((item) => {
                  const name = item.name ?? (item.status === "approved" ? text.movedPerson : text.unnamed);
                  return (
                    <li key={item.id} className={cardClass()} data-testid="my-relocation-request">
                      <p className="text-lg font-bold break-words">{name}</p>
                      <p className="text-lg break-words">{fill(text.route, { from: item.from, to: item.to })}</p>
                      <p className="text-lg break-words">{fill(text.reasonLine, { reason: item.note ?? text.reasons[item.reason] })}</p>
                      <p className="text-lg font-semibold">{text.statuses[item.status]}</p>
                      <p className="text-base text-ink-muted">{fill(text.requestedOn, { date: day.format(new Date(item.createdAt)) })}</p>
                      {item.status === "pending" && (
                        <form action={cancelRelocationAction}>
                          <input type="hidden" name={RELOCATION_REQUEST_FIELDS.request} value={item.id} />
                          <SubmitButton className={buttonClass("secondary")} pendingLabel={text.saving} aria-label={`${text.cancel}: ${name}`}>
                            {text.cancel}
                          </SubmitButton>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
      )}
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.backLink}
      </Link>
    </PageShell>
  );
}
