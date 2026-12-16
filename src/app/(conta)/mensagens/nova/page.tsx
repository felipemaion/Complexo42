import type { Metadata } from "next";
import { redirect, notFound } from "next/navigation";
import { z } from "zod";
import { instance } from "@config/instance";
import { Composer } from "@/modules/messages/components/composer";
import { RecipientSearch } from "@/modules/messages/components/recipient-search";
import { readPeer, type MessagesClient } from "@/modules/messages/server/messages";
import { buttonClass, PageShell, SubmitButton } from "@/modules/ui";
import { requireUserClient } from "@/server/auth/session";
import { searchRecipientsAction, sendMessageAction, unblockAction } from "../actions";

export const metadata: Metadata = { title: instance.messages.newTitle };

const t = instance.messages;
const houseNames = Object.fromEntries(instance.houses.map((house) => [house.id, house.name]));

// Nova mensagem (ADR 0023): sem `para`, a busca pelo nome; com ela, o campo de escrever. Quem já tem conversa com a
// pessoa vai direto para ela.
export default async function NewMessagePage({ searchParams }: Readonly<{ searchParams: Promise<{ para?: string }> }>) {
  const { client } = await requireUserClient();
  const { para } = await searchParams;
  if (para === undefined) {
    return (
      <PageShell width="form">
        <h1 className="text-3xl font-bold sm:text-4xl">{t.newTitle}</h1>
        <RecipientSearch text={t} houseNames={houseNames} action={searchRecipientsAction} />
      </PageShell>
    );
  }
  const memberId = z.guid().safeParse(para);
  const peer = memberId.success ? await readPeer(client as unknown as MessagesClient, memberId.data) : null;
  if (!peer) notFound();
  if (peer.conversationId) redirect(`/mensagens/${peer.conversationId}`);
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold break-words sm:text-4xl">{t.writeTo.replace("{name}", () => peer.name ?? t.unnamed)}</h1>
      {peer.house && <p className="text-lg text-ink-muted">{houseNames[peer.house]}</p>}
      <p className="text-base text-ink-muted">{t.retentionNotice.replace("{days}", String(t.retentionDays))}</p>
      {peer.blocked ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-lg">{t.blockedNotice}</p>
          <form action={unblockAction}>
            <input type="hidden" name="pessoa" value={peer.id} />
            <SubmitButton className={buttonClass("primary")} pendingLabel={t.working}>
              {t.unblock}
            </SubmitButton>
          </form>
        </div>
      ) : (
        <Composer to={peer.id} text={t} action={sendMessageAction} />
      )}
    </PageShell>
  );
}
