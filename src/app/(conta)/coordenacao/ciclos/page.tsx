import type { Metadata } from "next";
import Link from "next/link";
import { Fragment } from "react";
import { instance } from "@config/instance";
import { COORDINATION_PATH } from "@/modules/access";
import { requireCoordinationScreen } from "@/modules/houses";
import {
  autoWindowDates,
  CYCLE_FIELDS,
  cyclesView,
  formatDay,
  readCycles,
  readWindowsAdmin,
  windowNoteOf,
  type Cycle,
  type WindowKind,
  type WindowNote,
  type WindowsAdmin,
} from "@/modules/cycles";
import { lookupOwn } from "@/lib/lookup-own";
import { buttonClass, cardClass, CloseDetailsButton, ConfirmDetails, fieldClass, noticeClass, PageShell, SubmitButton, textLinkClass } from "@/modules/ui";
import { closeCycleAction, createCycleAction, reopenCycleAction, saveDatesAction, setWindowAction, startCycleAction } from "./actions";

export const metadata: Metadata = { title: instance.cycles.title };

const t = instance.cycles;
const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`{${key}}`, value), template);
const moment = (iso: string) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(iso));

function datesLine(cycle: Cycle): string {
  const start = cycle.plannedStart && formatDay(cycle.plannedStart);
  const end = cycle.plannedEnd && formatDay(cycle.plannedEnd);
  if (start && end) return fill(t.datesBoth, { start, end });
  if (start) return fill(t.datesStart, { start });
  if (end) return fill(t.datesEnd, { end });
  return t.noDates;
}

/** As datas das janelas automáticas deste ciclo, para a nacional conferir o que o banco vai calcular. */
function WindowDates({ cycle }: Readonly<{ cycle: Cycle }>) {
  if (!cycle.plannedStart) return null;
  const dates = autoWindowDates(cycle.plannedStart);
  return (
    <ul className="list-disc pl-6 text-lg text-ink-muted">
      <li>
        {t.registration.title}:{" "}
        {cycle.status === "running"
          ? t.registration.runningRange
          : fill(t.registration.datesRange, { from: formatDay(dates.registrationFrom), to: formatDay(cycle.plannedStart) })}
      </li>
      <li>
        {t.swap.title}: {fill(t.swap.datesRange, { from: formatDay(dates.swapFrom), to: formatDay(dates.swapTo) })}
      </li>
    </ul>
  );
}

function DatesFields({ cycle, idPrefix }: Readonly<{ cycle: Cycle | null; idPrefix: string }>) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 text-lg font-semibold">{t.datesLegend}</legend>
      <div className="flex flex-col gap-3 sm:flex-row">
        <label className="flex flex-1 flex-col gap-1 text-lg" htmlFor={`${idPrefix}-start`}>
          {t.startLabel}
          <input id={`${idPrefix}-start`} name={CYCLE_FIELDS.start} type="date" defaultValue={cycle?.plannedStart ?? ""} className={fieldClass()} />
        </label>
        <label className="flex flex-1 flex-col gap-1 text-lg" htmlFor={`${idPrefix}-end`}>
          {t.endLabel}
          <input id={`${idPrefix}-end`} name={CYCLE_FIELDS.end} type="date" defaultValue={cycle?.plannedEnd ?? ""} className={fieldClass()} />
        </label>
      </div>
    </fieldset>
  );
}

function CycleCard({ cycle, testId, children }: Readonly<{ cycle: Cycle; testId: string; children: React.ReactNode }>) {
  return (
    <div className={`${cardClass()} flex flex-col gap-4`} data-testid={testId} data-cycle={cycle.id}>
      <h3 className="text-2xl font-bold">{fill(t.cycleName, { number: String(cycle.number) })}</h3>
      {cycle.startedAt && cycle.status !== "planned" && <p className="text-lg">{fill(t.startedOn, { date: moment(cycle.startedAt) })}</p>}
      {cycle.closedAt && <p className="text-lg">{fill(t.closedOn, { date: moment(cycle.closedAt) })}</p>}
      <p className="text-lg">{datesLine(cycle)}</p>
      {cycle.status !== "closed" && <WindowDates cycle={cycle} />}
      {children}
    </div>
  );
}

function SaveDates({ cycle }: Readonly<{ cycle: Cycle }>) {
  return (
    <form action={saveDatesAction} className="flex flex-col gap-3">
      <input type="hidden" name={CYCLE_FIELDS.cycle} value={cycle.id} />
      <DatesFields cycle={cycle} idPrefix={`dates-${cycle.number}`} />
      <SubmitButton className={`${buttonClass("secondary")} self-start`} pendingLabel={t.saving}>
        {t.saveDates}
      </SubmitButton>
    </form>
  );
}

function CycleButton({ cycle, action, label, variant }: Readonly<{ cycle: Cycle; action: (form: FormData) => Promise<void>; label: string; variant: "primary" }>) {
  return (
    <form action={action}>
      <input type="hidden" name={CYCLE_FIELDS.cycle} value={cycle.id} />
      <SubmitButton className={buttonClass(variant, "lg")} pendingLabel={t.saving}>
        {label}
      </SubmitButton>
    </form>
  );
}

/** Fechar e reabrir em dois passos: o primeiro botão só abre a explicação; o segundo, que diz o que vai acontecer, confirma. */
function ConfirmCycle({ cycle, action, label, explain, confirm, variant }: Readonly<{ cycle: Cycle; action: (form: FormData) => Promise<void>; label: string; explain: string; confirm: string; variant: "secondary" | "danger" }>) {
  const number = String(cycle.number);
  // O primeiro botão é neutro (só abre a explicação); a cor do perigo fica no que confirma.
  return (
    <ConfirmDetails summaryClassName={`${buttonClass("secondary", "lg")} inline-flex`} label={label}>
      <div className="flex flex-col gap-3">
        <p className={noticeClass("info")} tabIndex={-1} data-focus-on-open>
          {fill(explain, { number })}
        </p>
        <form action={action} className="flex flex-col gap-3 sm:flex-row">
          <input type="hidden" name={CYCLE_FIELDS.cycle} value={cycle.id} />
          <SubmitButton className={buttonClass(variant, "lg")} pendingLabel={t.saving}>
            {fill(confirm, { number })}
          </SubmitButton>
          <CloseDetailsButton className={buttonClass("secondary", "lg")}>{t.cancel}</CloseDetailsButton>
        </form>
      </div>
    </ConfirmDetails>
  );
}

/** Quantas pessoas da lista esperam o cadastro abrir (#701); vazio sem ninguém. */
function waitingText(waiting: number): string {
  if (waiting === 0) return "";
  return waiting === 1 ? t.registration.waitingOne : fill(t.registration.waitingMany, { count: String(waiting) });
}

/** O motivo do estado, em texto; vazio quando não há o que dizer. */
function noteText(kind: WindowKind, note: WindowNote): string {
  switch (note.kind) {
    case "manual": return t.forcedNote;
    case "running": return t.registration.runningNote;
    case "late": return t.registration.lateNote;
    case "no_date": return t[kind].noDatesNote;
    case "until": return fill(t.untilDate, { date: formatDay(note.date) });
    case "opens": return fill(t.opensOn, { date: formatDay(note.date) });
    case "past": return "";
  }
}

function WindowCard({ kind, mode, open, note, waiting = 0 }: Readonly<{ kind: WindowKind; mode: "auto" | "open" | "closed"; open: boolean; note: string; waiting?: number }>) {
  const text = t[kind];
  return (
    <form action={setWindowAction} className={`${cardClass()} flex flex-col gap-4`} data-testid={`window-${kind}`} data-open={open ? "true" : "false"} data-mode={mode}>
      <h3 id={`window-${kind}-title`} className="text-2xl font-bold">
        {text.title}
      </h3>
      <p className="text-lg text-ink-muted">{text.rule}</p>
      <p className={noticeClass(open ? "success" : "info")} data-testid={`window-${kind}-state`}>
        <span className="block text-xl font-semibold">{open ? text.stateOpen : text.stateClosed}</span>
        {note && <span className="block text-lg">{note}</span>}
      </p>
      {waiting > 0 && (
        <p className={noticeClass("info")} data-testid="registration-waiting">
          {waitingText(waiting)}
        </p>
      )}
      <input type="hidden" name={CYCLE_FIELDS.kind} value={kind} />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-lg font-semibold">{t.modeLegend}</legend>
        {(["auto", "open", "closed"] as const).map((option) => (
          <label key={option} className="flex min-h-11 items-center gap-3 text-lg">
            <input type="radio" name={CYCLE_FIELDS.mode} value={option} defaultChecked={option === mode} className="size-5" />
            {text.modes[option]}
          </label>
        ))}
      </fieldset>
      <SubmitButton className={`${buttonClass("secondary")} self-start`} pendingLabel={t.saving}>
        {t.saveMode}
      </SubmitButton>
    </form>
  );
}

/** Resumo no topo, com âncoras: no celular a página é longa, e o estado de tudo cabe numa olhada. */
function Summary({ view, windows, notes }: Readonly<{ view: ReturnType<typeof cyclesView>; windows: WindowsAdmin | null; notes: Record<WindowKind, string> }>) {
  const name = (template: string, cycle: Cycle) => fill(template, { number: String(cycle.number) });
  // Um item por linha, separados por traço (relatório de UX 2026-12-16, A15): o link diz só o que é e o estado; a
  // explicação da janela vem embaixo, em texto comum, para não virar um bloco de links sublinhados emendados.
  const item = (href: string, text: string, note = "") => (
    <li className="flex flex-col border-t border-line py-1 first:border-t-0">
      <a href={href} className={`${textLinkClass()} inline-flex min-h-11 items-center self-start`}>
        {text}
      </a>
      {note && <span className="pb-2 text-base text-ink-muted">{note}</span>}
    </li>
  );
  return (
    <nav aria-labelledby="summary-title" className={`${cardClass()} flex flex-col gap-2`} data-testid="cycles-summary">
      <h2 id="summary-title" className="text-xl font-bold">
        {t.summaryTitle}
      </h2>
      <ul role="list" className="flex flex-col text-lg">
        {item("#running-title", view.running ? name(t.summaryRunning, view.running) : t.summaryNoRunning)}
        {item("#planned-title", view.planned ? name(t.summaryPlanned, view.planned) : t.summaryNoPlanned)}
        {view.lastClosed && item("#closed-title", name(t.summaryLastClosed, view.lastClosed))}
        {windows &&
          (["swap", "registration"] as const).map((kind) => (
            <Fragment key={kind}>{item(`#window-${kind}-title`, `${t[kind].title}: ${windows[kind].open ? t[kind].stateOpen : t[kind].stateClosed}`, notes[kind])}</Fragment>
          ))}
      </ul>
    </nav>
  );
}

// Ciclos e janelas de cadastro e de troca (#607, ADR 0016): só a coordenação nacional (os outros
// recebem 404). O banco confere quem muda, recusa o que não cabe no estado do ciclo e audita.
export default async function CyclesPage({ searchParams }: Readonly<{ searchParams: Promise<{ ok?: string; erro?: string }> }>) {
  const { client } = await requireCoordinationScreen("window");
  const query = await searchParams;
  const [cycles, windows] = await Promise.all([readCycles(client), readWindowsAdmin(client)]);
  const view = cyclesView(cycles);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const note = (kind: WindowKind): WindowNote | null => (windows ? windowNoteOf(kind, windows[kind], view, today) : null);
  const cardNote = (kind: WindowKind) => { const n = note(kind); return n ? noteText(kind, n) : ""; };
  // No resumo, o modo manual é só uma marca; a explicação de como voltar fica no cartão da janela.
  const summaryNote = (kind: WindowKind) => (note(kind)?.kind === "manual" ? t.summaryManual : cardNote(kind));
  const notes = { swap: summaryNote("swap"), registration: [summaryNote("registration"), waitingText(windows?.registrationWaiting ?? 0)].filter(Boolean).join(" ") };
  const done = query.ok ? lookupOwn(t.done, query.ok) : undefined;
  const error = query.erro ? (lookupOwn(t.errors, query.erro) ?? t.errors.failed) : undefined;
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{t.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{t.intro}</p>
      <Summary view={view} windows={windows} notes={notes} />
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {error}
        </p>
      )}
      {done && (
        <p role="status" className={noticeClass("success")} data-testid="cycles-done">
          {done}
        </p>
      )}

      <section className="flex flex-col gap-4" aria-labelledby="running-title">
        <h2 id="running-title" className="text-2xl font-bold">
          {t.runningTitle}
        </h2>
        {view.running ? (
          <CycleCard cycle={view.running} testId="cycle-running">
            <SaveDates cycle={view.running} />
            <ConfirmCycle cycle={view.running} action={closeCycleAction} label={t.closeButton} explain={t.closeExplain} confirm={t.closeConfirm} variant="danger" />
          </CycleCard>
        ) : (
          <p className="text-lg">{t.runningNone}</p>
        )}
      </section>

      <section className="flex flex-col gap-4" aria-labelledby="planned-title">
        <h2 id="planned-title" className="text-2xl font-bold">
          {t.plannedTitle}
        </h2>
        {view.planned ? (
          <CycleCard cycle={view.planned} testId="cycle-planned">
            <SaveDates cycle={view.planned} />
            {view.running ? (
              <p className={noticeClass("info")}>{t.startBlocked}</p>
            ) : (
              <>
                <p className="text-lg text-ink-muted">{t.startExplain}</p>
                <CycleButton cycle={view.planned} action={startCycleAction} label={t.startButton} variant="primary" />
              </>
            )}
          </CycleCard>
        ) : (
          <form action={createCycleAction} className={`${cardClass()} flex flex-col gap-4`} data-testid="cycle-create">
            <p className="text-lg">{t.plannedNone}</p>
            <DatesFields cycle={null} idPrefix="new" />
            <SubmitButton className={`${buttonClass("primary", "lg")} self-start`} pendingLabel={t.saving}>
              {t.createButton}
            </SubmitButton>
          </form>
        )}
      </section>

      {view.lastClosed && (
        <section className="flex flex-col gap-4" aria-labelledby="closed-title">
          <h2 id="closed-title" className="text-2xl font-bold">
            {t.lastClosedTitle}
          </h2>
          <CycleCard cycle={view.lastClosed} testId="cycle-closed">
            {view.canReopen ? (
              <>
                <ConfirmCycle cycle={view.lastClosed} action={reopenCycleAction} label={t.reopenButton} explain={t.reopenHint} confirm={t.reopenConfirm} variant="secondary" />
              </>
            ) : (
              <p className="text-lg text-ink-muted">{t.reopenBlocked}</p>
            )}
          </CycleCard>
        </section>
      )}

      {windows && (
        <section className="flex flex-col gap-4" aria-labelledby="windows-title">
          <h2 id="windows-title" className="text-2xl font-bold">
            {t.windowsTitle}
          </h2>
          <p className="max-w-prose text-lg text-ink-muted">{t.windowsIntro}</p>
          <WindowCard kind="swap" mode={windows.swap.mode} open={windows.swap.open} note={cardNote("swap")} />
          <WindowCard kind="registration" mode={windows.registration.mode} open={windows.registration.open} note={cardNote("registration")} waiting={windows.registrationWaiting} />
        </section>
      )}

      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {instance.questionnaireCoordination.backLink}
      </Link>
    </PageShell>
  );
}
