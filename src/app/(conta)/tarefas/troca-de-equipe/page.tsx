import type { Metadata } from "next";
import Link from "next/link";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { ANY_TEAM, readMyTeamSwap, swapDay, swapDayMonth, type MyTeamSwap } from "@/modules/teams";
import { lookupOwn } from "@/lib/lookup-own";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, noticeClass, PageShell, SubmitButton, textLinkClass } from "@/modules/ui";
import { cancelSwapAction, requestSwapAction } from "./actions";

export const metadata: Metadata = { title: instance.teamSwap.title };

const t = instance.teamSwap;
const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`{${key}}`, value), template);

function windowLine(swap: MyTeamSwap): string {
  if (!swap.windowOpen) return t.windowClosed;
  return swap.windowUntil ? fill(t.windowOpenUntil, { date: swapDayMonth(swap.windowUntil) }) : t.windowOpen;
}

// Trocar de equipe (#607, ADR 0016 item 9): na janela, o membro pede outra equipe da região, ou qualquer outra, e
// acompanha o pedido. Conforto, não segurança (R15): `request_team_swap` confere a janela e as opções no banco.
export default async function TeamSwapPage({ searchParams }: Readonly<{ searchParams: Promise<{ erro?: string; ok?: string }> }>) {
  // O guard (404 para quem não é membro de verdade) está no layout.
  await requireUserClient();
  const client = await sessionHouseClient();
  const state = client ? await readMyTeamSwap(client) : ({ ok: false } as const);
  const query = await searchParams;
  const error = lookupOwn(t.errors, query.erro);
  const done = lookupOwn(t.done, query.ok);
  const swap = state.ok ? state.swap : null;
  const pending = swap?.request?.status === "pending" ? swap.request : null;
  const last = swap?.request && swap.request.status !== "pending" ? swap.request : null;
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{t.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{t.intro}</p>
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {error}
        </p>
      )}
      {done && (
        <p role="status" className={noticeClass("success")} data-testid="swap-done">
          {done}
        </p>
      )}
      {swap === null ? (
        <p role="alert" className={noticeClass("error")}>
          {t.loadFailed}
        </p>
      ) : (
        <>
          <p className={noticeClass(swap.windowOpen ? "success" : "info")} data-testid="swap-window" data-open={swap.windowOpen}>
            {windowLine(swap)}
          </p>
          {swap.team === null ? (
            <p className="text-lg" data-testid="swap-no-team">
              {t.noTeam}
            </p>
          ) : (
            <p className="text-lg" data-testid="swap-team">
              {fill(t.currentTeam, { team: swap.team.name })}
            </p>
          )}
          {pending && (
            <section aria-labelledby="swap-pending-title" className={cardClass()} data-testid="swap-pending">
              <h2 id="swap-pending-title" className="text-xl font-bold">
                {t.pendingTitle}
              </h2>
              <p className="text-lg">
                {fill(t.pendingLine, { from: pending.fromTeamName, to: pending.toTeamName ?? t.anyTeamShort, date: swapDay(pending.createdAt) })}
              </p>
              <p className="text-base text-ink-muted">{fill(t.nextSteps, { from: pending.fromTeamName })}</p>
              <form action={cancelSwapAction}>
                <SubmitButton className={`${buttonClass("secondary")} self-start`} pendingLabel={t.canceling}>
                  {t.cancelButton}
                </SubmitButton>
              </form>
            </section>
          )}
          {last && (
            <p className="text-lg text-ink-muted" data-testid="swap-last" data-status={last.status}>
              {fill(lookupOwn(t.last, last.status) ?? "", { date: swapDay(last.closedAt ?? last.createdAt) })}
            </p>
          )}
          {swap.windowOpen && swap.team !== null && !pending && (
            <form action={requestSwapAction} className={cardClass()} data-testid="swap-form">
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-xl font-bold">{t.formLegend}</legend>
                {swap.options.length === 0 && <p className="text-base text-ink-muted">{t.noOptions}</p>}
                {swap.options.map((option) => (
                  <label key={option.id} className="flex min-h-11 items-center gap-3 text-lg break-words">
                    <input type="radio" name="equipe" value={option.id} required className="size-5 shrink-0" />
                    {option.name}
                  </label>
                ))}
                <label className="flex min-h-11 items-center gap-3 text-lg">
                  <input type="radio" name="equipe" value={ANY_TEAM} required className="size-5 shrink-0" />
                  {t.anyTeam}
                </label>
              </fieldset>
              <p className="text-base text-ink-muted">{t.formHint}</p>
              <SubmitButton className={`${buttonClass("primary", "lg")} self-start`} pendingLabel={t.sending}>
                {t.submit}
              </SubmitButton>
            </form>
          )}
        </>
      )}
      <Link href="/tarefas" className={`${textLinkClass()} self-center`}>
        {instance.teamWork.title}
      </Link>
    </PageShell>
  );
}
