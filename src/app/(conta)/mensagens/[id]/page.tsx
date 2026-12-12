import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { instance } from "@config/instance";
import { Composer } from "@/modules/messages/components/composer";
import { MarkRead, ScrollToNewest } from "@/modules/messages/components/mark-read";
import { Outcome, type OutcomeQuery } from "@/modules/messages/components/notices";
import { ReasonField } from "@/modules/messages/components/reason-field";
import { messageTime } from "@/modules/messages/domain/format";
import { readConversation, type MessagesClient, type Peer, type ShownMessage } from "@/modules/messages/server/messages";
import { buttonClass, cardClass, CloseDetailsButton, ConfirmDetails, PageShell, SubmitButton, textLinkClass } from "@/modules/ui";
import { personPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { blockAction, deleteConversationAction, deleteForBothAction, deleteForMeAction, markReadAction, reportMessageAction, sendMessageAction } from "../actions";

export const metadata: Metadata = { title: instance.messages.title };

const t = instance.messages;
const link = `${textLinkClass()} self-start`;
const panel = `${cardClass()} mt-2`;

function Ids({ conversation, message, peer }: Readonly<{ conversation: string; message?: string; peer?: string }>) {
  return (
    <>
      <input type="hidden" name="conversa" value={conversation} />
      {message && <input type="hidden" name="mensagem" value={message} />}
      {peer && <input type="hidden" name="pessoa" value={peer} />}
    </>
  );
}

function Cancel() {
  return <CloseDetailsButton className={buttonClass("secondary")}>{t.cancel}</CloseDetailsButton>;
}

function MessageItem({ message, conversation }: Readonly<{ message: ShownMessage; conversation: string }>) {
  const erases = message.erasesInDays === null ? null : message.erasesInDays === 1 ? t.erasesOne : t.erasesMany.replace("{days}", String(message.erasesInDays));
  return (
    <li className={`flex max-w-[85%] flex-col gap-1 ${message.fromMe ? "items-end self-end" : "items-start self-start"}`} data-testid="message">
      <p
        className={`rounded-control border border-line px-4 py-3 text-lg break-words whitespace-pre-wrap ${message.fromMe ? "bg-surface" : "bg-canvas"} ${message.erased ? "text-ink-muted italic" : ""}`}
      >
        {message.erased ? t.erasedPreview : (message.text ?? t.unreadable)}
      </p>
      <p className="text-sm text-ink-muted">
        {messageTime(message.at)}
        {message.fromMe && !message.erased && ` · ${message.read ? t.read : t.sent}`}
        {erases && ` · ${erases}`}
      </p>
      <ConfirmDetails
        summaryClassName={`${textLinkClass()} text-sm`}
        label={
          <>
            {t.messageActions}
            <span className="sr-only"> {t.messageActionsContext.replace("{time}", messageTime(message.at))}</span>
          </>
        }
      >
        <div className={panel} tabIndex={-1} data-focus-on-open>
          <form action={deleteForMeAction}>
            <Ids conversation={conversation} message={message.id} />
            <SubmitButton className={buttonClass("secondary")} pendingLabel={t.working}>
              {t.deleteForMe}
            </SubmitButton>
          </form>
          {message.fromMe && !message.erased && (
            <form action={deleteForBothAction} className="flex flex-col gap-1">
              <Ids conversation={conversation} message={message.id} />
              <SubmitButton className={`${buttonClass("secondary")} self-start`} pendingLabel={t.working}>
                {t.deleteForBoth}
              </SubmitButton>
              <span className="text-sm text-ink-muted">{t.deleteForBothHint}</span>
            </form>
          )}
          {!message.fromMe && (
            <form action={reportMessageAction} className="flex flex-col gap-2 border-t border-line pt-3">
              <Ids conversation={conversation} message={message.id} />
              <p className="font-semibold">{t.reportTitle}</p>
              <p className="text-base">{t.reportHint}</p>
              <ReasonField id={`motivo-${message.id}`} label={t.reasonLabel} />
              <SubmitButton className={`${buttonClass("secondary")} self-start`} pendingLabel={t.working}>
                {t.reportButton}
              </SubmitButton>
            </form>
          )}
          <Cancel />
        </div>
      </ConfirmDetails>
    </li>
  );
}

function ConversationOptions({ conversation, peer }: Readonly<{ conversation: string; peer: Peer | null }>) {
  return (
    <ConfirmDetails summaryClassName={buttonClass("secondary")} label={t.conversationActions}>
      <div className={panel} tabIndex={-1} data-focus-on-open>
        {peer && (
          <Link href={personPath(peer.id)} className={link}>
            {t.viewProfile}
          </Link>
        )}
        <form action={deleteConversationAction} className="flex flex-col gap-1">
          <Ids conversation={conversation} />
          <p className="font-semibold">{t.deleteConversation}</p>
          <p className="text-base">{t.deleteConversationHint}</p>
          <SubmitButton className={`${buttonClass("secondary")} self-start`} pendingLabel={t.working}>
            {t.deleteConversationConfirm}
          </SubmitButton>
        </form>
        {peer && !peer.blocked && (
          <form action={blockAction} className="flex flex-col gap-2 border-t border-line pt-3">
            <Ids conversation={conversation} peer={peer.id} />
            <p className="font-semibold break-words">{t.blockTitle.replace("{name}", peer.name ?? t.unnamed)}</p>
            <p className="text-base">{t.blockHint}</p>
            {peer.received && (
              <>
                <ReasonField id="motivo-bloqueio" label={t.blockReasonLabel} />
                <p className="text-base">{t.blockReportHint}</p>
              </>
            )}
            <div className="flex flex-wrap gap-3">
              <SubmitButton className={buttonClass("secondary")} pendingLabel={t.working}>
                {t.block}
              </SubmitButton>
              {peer.received && (
                <button type="submit" name="denunciar" value="1" className={buttonClass("secondary")}>
                  {t.blockAndReport}
                </button>
              )}
            </div>
          </form>
        )}
        <Cancel />
      </div>
    </ConfirmDetails>
  );
}

// Uma conversa (ADR 0023). Quem não participa recebe 404: a RLS não devolve nada.
export default async function ConversationPage({
  params,
  searchParams,
}: Readonly<{ params: Promise<{ id: string }>; searchParams: Promise<OutcomeQuery & { antes?: string }> }>) {
  const { user, client } = await requireUserClient();
  const id = z.guid().safeParse((await params).id);
  const query = await searchParams;
  const before = query.antes && !Number.isNaN(Date.parse(query.antes)) ? query.antes : null;
  const conversation = id.success ? await readConversation(client as unknown as MessagesClient, user.id, id.data, before) : null;
  if (!conversation) notFound();
  const { peer, messages } = conversation;
  const unread = messages.filter((message) => !message.fromMe && !message.read);
  const newest = messages.at(-1);
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold break-words sm:text-4xl" data-testid="conversation-peer">
        {peer ? (peer.name ?? t.unnamed) : t.deletedAccount}
      </h1>
      <ConversationOptions conversation={conversation.id} peer={peer} />
      <p className="text-base text-ink-muted">{t.retentionNotice.replace("{days}", String(t.retentionDays))}</p>
      <Outcome query={query} />
      {conversation.olderBefore && (
        <Link href={`/mensagens/${conversation.id}?${new URLSearchParams({ antes: conversation.olderBefore })}`} className={link}>
          {t.olderMessages}
        </Link>
      )}
      {messages.length === 0 ? (
        <p className="text-lg">{t.empty}</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {messages.map((message) => (
            <MessageItem key={message.id} message={message} conversation={conversation.id} />
          ))}
        </ul>
      )}
      {/* Conversa longa abre nas mensagens novas; com um aviso no topo, ou nas anteriores, fica onde está. */}
      {messages.length > 4 && !before && !query.ok && !query.erro && <ScrollToNewest />}
      {unread.length > 0 && newest && <MarkRead conversation={conversation.id} until={newest.at} action={markReadAction} />}
      {peer && (peer.blocked ? <p className="text-lg">{t.blockedNotice}</p> : <Composer to={peer.id} text={t} action={sendMessageAction} />)}
    </PageShell>
  );
}
