"use client";
// Coordenação estadual pelo mapa do Brasil (#541). O desenho vem pronto do servidor (children, com `data-code` = sigla
// da UF) e nunca entra no pacote do navegador; aqui só se pinta pelo CSS e se trata o clique e o hover por delegação. A
// lista dos estados é o caminho pelo teclado e fica sincronizada com o mapa (`aria-pressed`). Nomear e retirar são
// forms de server action; a resposta de nomear é neutra, como na tela de papéis.
import { useActionState, useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { buttonClass, cardClass, fieldClass, noticeClass } from "@/modules/ui";
import type { CoordinatorError, CoordinatorState } from "../domain/regions";
import { STATE_COORDINATION_FIELDS as FIELDS, brazilMapCss, coordinationCounts, isStateCode, type StateCoordination, type StateCoordinator } from "../domain/state-coordination";

export type StateCoordinationText = {
  mapLabel: string;
  legendWith: string;
  legendWithout: string;
  mapHint: string;
  pickTitle: string;
  pickHint: string;
  statusWith: string;
  statusWithout: string;
  remove: string;
  emailLabel: string;
  button: string;
  note: string;
  done: string;
  listTitle: string;
  errors: Record<CoordinatorError, string>;
};

/** Cada pessoa com os textos prontos no servidor: o nome, "desde {data}" (`since`) e o rótulo do Retirar. */
export type StatePickerItem = Omit<StateCoordination, "coordinators"> & { coordinators: (StateCoordinator & { since: string; removeLabel: string })[] };

type Props = {
  states: readonly StatePickerItem[];
  initialCode: string | null;
  text: StateCoordinationText;
  actions: { name: (state: CoordinatorState, formData: FormData) => Promise<CoordinatorState>; revoke: (formData: FormData) => Promise<void> };
  children: ReactNode;
};

const SWATCH = "inline-block h-4 w-4 shrink-0 rounded";

export function StateCoordinationPicker({ states, initialCode, text, actions, children }: Props) {
  const mapId = useId().replaceAll(":", "");
  const [code, setCode] = useState(initialCode);
  const hoverLabel = useRef<HTMLParagraphElement>(null);
  const selected = states.find((state) => state.code === code) ?? null;
  const counts = coordinationCounts(states);
  const covered = states.filter((state) => state.coordinators.length > 0).map((state) => state.code);
  const status = (state: StatePickerItem) => (state.coordinators.length > 0 ? text.statusWith : text.statusWithout);

  const stateAt = (event: MouseEvent): StatePickerItem | null => {
    const value = (event.target as Element).closest("[data-code]")?.getAttribute("data-code");
    return isStateCode(value) ? (states.find((state) => state.code === value) ?? null) : null;
  };
  const onMapClick = (event: MouseEvent) => {
    const state = stateAt(event);
    if (state) setCode(state.code);
  };
  /** O rótulo do hover vai direto ao DOM: passar o mouse não re-renderiza a tela. */
  const onMapHover = (event: MouseEvent) => {
    const state = stateAt(event);
    if (hoverLabel.current) hoverLabel.current.textContent = state ? `${state.name} · ${status(state)}` : "";
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start gap-5">
        <section aria-label={text.mapLabel} className={`${cardClass()} flex min-w-0 flex-[999_1_560px] flex-col gap-3`}>
          <div className="flex flex-wrap items-center justify-between gap-4 text-sm">
            <div className="flex flex-wrap gap-4">
              <span className="flex items-center gap-2">
                <span aria-hidden="true" className={`${SWATCH} bg-primary`} />
                {text.legendWith.replace("{n}", String(counts.with))}
              </span>
              <span className="flex items-center gap-2">
                <span aria-hidden="true" className={`${SWATCH} border border-line bg-soft`} />
                {text.legendWithout.replace("{n}", String(counts.without))}
              </span>
            </div>
            <p ref={hoverLabel} aria-live="polite" className="min-h-5 text-ink-muted" />
          </div>
          <style>{brazilMapCss(`#${mapId}`, covered, code)}</style>
          {/* O mapa é só para o mouse; o teclado usa a lista dos estados abaixo, que escolhe o mesmo estado. */}
          <div id={mapId} className="mx-auto w-full max-w-2xl" onClick={onMapClick} onMouseOver={onMapHover} onMouseLeave={onMapHover}>
            {children}
          </div>
          <p className="text-sm text-ink-muted">{text.mapHint}</p>
        </section>

        <aside className={`${cardClass()} flex min-w-0 flex-[1_1_320px] flex-col gap-3`} aria-labelledby={`${mapId}-uf`}>
          {selected ? (
            <>
              <h2 id={`${mapId}-uf`} className="text-2xl font-bold">
                {selected.name}
              </h2>
              <p className="text-ink-muted">{status(selected)}</p>
              <ul className="flex flex-col gap-2">
                {selected.coordinators.map((person) => (
                  <li key={person.assignmentId} className="flex items-center gap-3 rounded-control border border-line px-3 py-2">
                    <span className="flex flex-1 flex-col">
                      <span className="font-semibold">{person.name}</span>
                      <span className="text-sm text-ink-muted">{person.since}</span>
                    </span>
                    <form action={actions.revoke}>
                      <input type="hidden" name={FIELDS.assignment} value={person.assignmentId} />
                      <input type="hidden" name={FIELDS.code} value={selected.code} />
                      <button type="submit" aria-label={person.removeLabel} className={buttonClass("danger", "md")}>
                        {text.remove}
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
              <NameForm key={selected.code} stateId={selected.id} action={actions.name} text={text} />
            </>
          ) : (
            <>
              <h2 id={`${mapId}-uf`} className="text-xl font-bold">
                {text.pickTitle}
              </h2>
              <p className="text-ink-muted">{text.pickHint}</p>
            </>
          )}
        </aside>
      </div>

      <section aria-labelledby={`${mapId}-list`} className={`${cardClass()} flex flex-col gap-3`}>
        <h2 id={`${mapId}-list`} className="text-xl font-bold">
          {text.listTitle}
        </h2>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2">
          {states.map((state) => (
            <li key={state.code}>
              <button
                type="button"
                aria-pressed={state.code === code}
                onClick={() => setCode(state.code)}
                className="flex w-full items-center gap-3 rounded-control border border-line px-3 py-2 text-left aria-pressed:border-primary aria-pressed:bg-soft"
              >
                <span aria-hidden="true" className={`${SWATCH} ${state.coordinators.length > 0 ? "bg-primary" : "border border-line bg-soft"}`} />
                <span className="flex flex-1 flex-col">
                  <span className="font-semibold">{state.name}</span>
                  <span className="text-sm text-ink-muted">{status(state)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function NameForm({ stateId, action, text }: Readonly<{ stateId: string; action: Props["actions"]["name"]; text: StateCoordinationText }>) {
  const [state, formAction, pending] = useActionState(action, { status: "idle" });
  return (
    <form action={formAction} className="flex flex-col gap-3">
      {state.status === "done" && (
        <p role="status" className={noticeClass("success")}>
          {text.done}
        </p>
      )}
      {state.status === "error" && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[state.error]}
        </p>
      )}
      <input type="hidden" name={FIELDS.state} value={stateId} />
      <label className="flex flex-col gap-1 font-semibold">
        {text.emailLabel}
        <input type="email" name={FIELDS.email} required autoComplete="off" maxLength={254} className={fieldClass()} />
      </label>
      <button type="submit" disabled={pending} className={buttonClass("primary", "lg")}>
        {text.button}
      </button>
      <p className="text-sm text-ink-muted">{text.note}</p>
    </form>
  );
}
