import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { Outcome, type OutcomeQuery } from "@/modules/messages/components/notices";
import { readBlockedMembers, type MessagesClient } from "@/modules/messages/server/messages";
import { buttonClass, cardClass, noticeClass, PageShell, SubmitButton } from "@/modules/ui";
import { requireUserClient } from "@/server/auth/session";
import { unblockAction } from "../../mensagens/actions";

export const metadata: Metadata = { title: instance.messages.blockedTitle };

const t = instance.messages;

export default async function BlockedMembersPage({ searchParams }: Readonly<{ searchParams: Promise<OutcomeQuery> }>) {
  const { client } = await requireUserClient();
  if (!t.enabled) notFound();
  const blocked = await readBlockedMembers(client as unknown as MessagesClient);
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{t.blockedTitle}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{t.blockedIntro}</p>
      <Outcome query={await searchParams} />
      {blocked === null ? (
        <p role="alert" className={noticeClass("error")}>
          {t.errors.load}
        </p>
      ) : blocked.length === 0 ? (
        <p className="text-lg">{t.blockedEmpty}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {blocked.map((person) => (
            <li key={person.id} className={cardClass()} data-testid="blocked-member">
              <p className="text-lg font-semibold break-words">{person.name ?? t.unnamed}</p>
              <p className="text-base text-ink-muted">
                {t.blockedSince.replace("{date}", new Date(person.since).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }))}
              </p>
              <form action={unblockAction}>
                <input type="hidden" name="pessoa" value={person.id} />
                <SubmitButton className={buttonClass("secondary")} pendingLabel={t.working} aria-label={`${t.unblock}: ${person.name ?? t.unnamed}`}>
                  {t.unblock}
                </SubmitButton>
              </form>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}
