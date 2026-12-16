import type { Metadata } from "next";
import Link from "next/link";
import { instance } from "@config/instance";
import { messageTime } from "@/modules/messages/domain/format";
import { inboxPulse } from "@/modules/messages/domain/pulse";
import { LiveRefresh } from "@/modules/messages/components/live-refresh";
import { Outcome, type OutcomeQuery } from "@/modules/messages/components/notices";
import { readInbox, type InboxItem, type MessagesClient } from "@/modules/messages/server/messages";
import { buttonClass, cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { requireUserClient } from "@/server/auth/session";
import { inboxPulseAction } from "./actions";

export const metadata: Metadata = { title: instance.messages.title };

const t = instance.messages;

function preview(item: InboxItem): string {
  if (item.erased) return t.erasedPreview;
  const text = item.preview ?? t.unreadable;
  return item.fromMe ? `${t.you}${text}` : text;
}

function Row({ item }: Readonly<{ item: InboxItem }>) {
  const unread = item.unread === 1 ? t.newTag : t.newTagMany;
  return (
    <li>
      <Link href={`/mensagens/${item.conversationId}`} className={`${cardClass()} no-underline`} data-testid="inbox-item">
        <span className="flex flex-wrap items-center gap-x-3">
          <span className={`text-lg break-words ${item.unread > 0 ? "font-bold" : "font-semibold"}`}>{item.peerGone ? t.deletedAccount : (item.peerName ?? t.unnamed)}</span>
          {item.unread > 0 && <span className="rounded-full bg-primary px-2 text-sm font-semibold text-on-primary">{unread.replace("{count}", String(item.unread))}</span>}
          <span className="ms-auto text-sm text-ink-muted">{messageTime(item.at)}</span>
        </span>
        <span className={`line-clamp-2 text-base break-words ${item.unread > 0 ? "text-ink" : "text-ink-muted"}`}>{preview(item)}</span>
        {item.fromMe && item.read && <span className="text-sm text-ink-muted">{t.read}</span>}
      </Link>
    </li>
  );
}

// A caixa de entrada (ADR 0023). A página seguinte vai pela chave (data e conversa), na URL.
export default async function InboxPage({ searchParams }: Readonly<{ searchParams: Promise<OutcomeQuery & { antes?: string; conversa?: string }> }>) {
  const { client } = await requireUserClient();
  const query = await searchParams;
  const cursor = query.antes && query.conversa && !Number.isNaN(Date.parse(query.antes)) ? { before: query.antes, beforeId: query.conversa } : null;
  const inbox = await readInbox(client as unknown as MessagesClient, cursor);
  return (
    <PageShell width="form">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold sm:text-4xl">{t.title}</h1>
        <Link href="/mensagens/nova" className={buttonClass("primary", "md")}>
          {t.newButton}
        </Link>
      </div>
      <p className="text-base text-ink-muted">{t.retentionNotice.replace("{days}", String(t.retentionDays))}</p>
      <Outcome query={query} />
      {!cursor && inbox.ok && <LiveRefresh shown={inboxPulse(inbox.items)} load={inboxPulseAction} />}
      {!inbox.ok ? (
        <p role="alert" className={noticeClass("error")}>
          {t.errors.load}
        </p>
      ) : inbox.items.length === 0 ? (
        <p className="text-lg">{t.empty}</p>
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            {inbox.items.map((item) => (
              <Row key={item.conversationId} item={item} />
            ))}
          </ul>
          {inbox.next && (
            <Link href={`/mensagens?${new URLSearchParams({ antes: inbox.next.before, conversa: inbox.next.beforeId })}`} className={`${textLinkClass()} self-start`}>
              {t.older}
            </Link>
          )}
        </>
      )}
    </PageShell>
  );
}
