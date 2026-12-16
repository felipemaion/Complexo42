"use client";
// Seleção de habilidades (#15, #406). São quase 100 itens em 17 grupos, então:
// - no topo, uma barra fixa com "Suas N de 10" e as escolhidas em chips, cada uma removível com um toque
//   (no celular, as 3 primeiras, em uma linha cada, e um "+N"; os chips rolam além de um quinto da tela);
// - os grupos são <details>, que recolhem e abrem até sem JavaScript;
// - a busca acha por nome, grupo ou sinônimo, destaca o termo e abre só os grupos com resultado;
// - no celular, "Salvar" fica fixo no rodapé, com aviso de alteração não salva (e ao sair da página).
// Sem nível: só marcar. No máximo, as outras ficam desabilitadas (o banco confere de qualquer jeito). As escolhidas
// saem no formulário como `habilidade`; as que a busca esconde continuam no formulário.
import { useEffect, useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { groupSkills, matchSkill, splitChosen, type BrowsableSkill } from "../domain/skill-browse";
import { buttonClass, fieldClass } from "@/modules/ui";
import { HighlightedText } from "./highlighted-text";

export type SkillPickerText = {
  searchLabel: string;
  counter: string;
  limitReached: string;
  empty: string;
  removeSkill: string;
  showMore: string;
  showLess: string;
  groupCount: string;
  groupCountOne: string;
  foundBy: string;
  suggestFromSearch: string;
  unsaved: string;
  saveButton: string;
};

type Props = {
  skills: readonly BrowsableSkill[];
  selected: readonly string[];
  max: number;
  text: SkillPickerText;
  /** O campo de sugestão da página, que "Sugerir" preenche com o termo buscado. */
  suggestInputId: string;
  /** A página voltou com erro do salvamento: restaura a seleção que a pessoa tentou salvar. */
  restoreDraft?: boolean;
};

/** A seleção que a pessoa tentou salvar, só nesta aba: o salvamento que falha recarrega a página. */
const DRAFT_KEY = "habilidades-rascunho";

function takeDraft(): string[] | null {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY);
    window.sessionStorage.removeItem(DRAFT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) && parsed.every((id) => typeof id === "string") ? parsed : null;
  } catch {
    return null;
  }
}

/** Quantas escolhidas cabem na barra do celular antes do "+N" (duas linhas de chips, para sobrar tela para a lista). */
const chipsOnPhone = 3;

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

export function SkillPicker({ skills, selected, max, text, suggestInputId, restoreDraft = false }: Readonly<Props>) {
  const byId = useMemo(() => new Map(skills.map((skill) => [skill.id, skill])), [skills]);
  const initial = useMemo(() => skills.filter((skill) => selected.includes(skill.id)).map((skill) => skill.id), [skills, selected]);
  const groups = useMemo(() => groupSkills(skills), [skills]);
  const [chosen, setChosen] = useState<readonly string[]>(initial);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(initial.map((id) => byId.get(id)?.category ?? "")));
  const [beforeSearch, setBeforeSearch] = useState<ReadonlySet<string> | null>(null);
  const [expanded, setExpanded] = useState(false);
  // Fica dentro do <form>: `pending` é o envio em curso. Volta a false sozinho, inclusive quando o salvamento falha.
  const { pending } = useFormStatus();
  const full = chosen.length >= max;
  const dirty = !same(chosen, initial);
  const matches = useMemo(() => new Map(skills.map((skill) => [skill.id, matchSkill(skill, query)])), [skills, query]);
  const anyShown = [...matches.values()].some((match) => match.found);
  const { hidden } = splitChosen(chosen, chipsOnPhone);

  // Sair com mudança pendente pede confirmação ao navegador (o texto da janela é do próprio navegador).
  // Depois de um salvamento que falhou, a seleção tentada volta (e com ela o aviso de não salvo). Só depois da
  // hidratação: o servidor não tem a sessionStorage.
  useEffect(() => {
    const draft = takeDraft();
    if (!restoreDraft || draft === null) return;
    const known = draft.filter((id) => byId.has(id)).slice(0, max);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restaura o rascunho uma vez, depois da hidratação
    setChosen(known);
    setOpen(new Set(known.map((id) => byId.get(id)?.category ?? "")));
  }, [restoreDraft, byId, max]);

  function keepDraft() {
    try {
      window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(chosen));
    } catch {
      // Sem armazenamento: se falhar, a página volta com o que está salvo.
    }
  }

  // Durante o envio não avisa; se o salvamento falhar, a mudança continua pendente e o aviso volta a valer.
  useEffect(() => {
    if (!dirty || pending) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, pending]);

  function search(value: string) {
    setQuery(value);
    if (value.trim() === "") {
      setOpen(beforeSearch ?? open);
      setBeforeSearch(null);
      return;
    }
    if (beforeSearch === null) setBeforeSearch(open);
    setOpen(new Set(skills.filter((skill) => matchSkill(skill, value).found).map((skill) => skill.category)));
  }

  function toggle(id: string, on: boolean) {
    setChosen((previous) => (on ? (previous.includes(id) || previous.length >= max ? previous : [...previous, id]) : previous.filter((other) => other !== id)));
  }

  function setGroupOpen(category: string, isOpen: boolean) {
    setOpen((previous) => {
      if (previous.has(category) === isOpen) return previous;
      const next = new Set(previous);
      if (isOpen) next.add(category);
      else next.delete(category);
      return next;
    });
  }

  function suggest() {
    const input = document.getElementById(suggestInputId);
    if (!(input instanceof HTMLInputElement)) return;
    input.value = query.trim();
    input.scrollIntoView({ block: "center" });
    input.focus();
  }

  const counter = text.counter.replace("{count}", String(chosen.length)).replace("{max}", String(max));

  return (
    <div className="flex flex-col gap-4">
      <div className="sticky top-0 z-10 -mx-4 flex flex-col gap-3 border-b border-line bg-surface px-4 py-3 sm:-mx-8 sm:px-8" data-testid="skills-chosen-bar">
        <p className="text-lg font-semibold" data-testid="skills-counter" aria-live="polite">
          {counter}
          {full && <span className="block text-base font-normal text-ink-muted">{text.limitReached}</span>}
        </p>
        {/* Teto de altura: com dez nomes longos, os chips tomavam a janela e a barra fixa cobria a lista. */}
        {chosen.length > 0 && (
          <ul className="flex max-h-[20vh] flex-wrap gap-2 overflow-y-auto p-1" aria-label={counter}>
            {chosen.map((id) => {
              const name = byId.get(id)?.name ?? id;
              const isExtra = hidden.includes(id);
              return (
                <li key={id} className={isExtra && !expanded ? "hidden sm:block" : undefined} data-testid="chosen-skill">
                  <button
                    type="button"
                    onClick={() => toggle(id, false)}
                    aria-label={`${text.removeSkill} ${name}`}
                    className="inline-flex min-h-target max-w-[8.5rem] items-center gap-2 rounded-full border-2 border-primary-ink bg-soft py-1 pr-2 pl-3 text-left text-base font-semibold hover:bg-surface sm:max-w-full"
                  >
                    {/* No celular, uma linha com reticências (o nome inteiro está no rótulo do botão); no computador, inteiro. */}
                    <span className="min-w-0 truncate sm:whitespace-normal sm:break-words">{name}</span>
                    <span aria-hidden="true" className="text-xl leading-none">
                      ×
                    </span>
                  </button>
                </li>
              );
            })}
            {hidden.length > 0 && (
              <li className="sm:hidden">
                <button type="button" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded} className="min-h-target rounded-full border-2 border-field px-3 text-base font-semibold">
                  {expanded ? text.showLess : text.showMore.replace("{count}", String(hidden.length))}
                </button>
              </li>
            )}
          </ul>
        )}
        <label className="flex flex-col gap-1 text-lg font-semibold">
          {text.searchLabel}
          <input type="search" value={query} onChange={(event) => search(event.target.value)} autoComplete="off" className={`${fieldClass()} font-normal`} />
        </label>
      </div>

      {!anyShown && (
        <div className="flex flex-col gap-3" role="status">
          <p className="text-lg">{text.empty}</p>
          <button type="button" onClick={suggest} className={buttonClass("secondary")}>
            {text.suggestFromSearch.replace("{term}", () => query.trim())}
          </button>
        </div>
      )}

      <div className="flex flex-col gap-2">
        {groups.map((group) => {
          const shown = group.skills.filter((skill) => matches.get(skill.id)?.found);
          const marked = group.skills.filter((skill) => chosen.includes(skill.id)).length;
          return (
            <details
              key={group.category}
              open={open.has(group.category)}
              onToggle={(event) => setGroupOpen(group.category, event.currentTarget.open)}
              hidden={shown.length === 0}
              className="rounded-control border border-line bg-surface"
              data-testid="skill-group"
            >
              <summary className="flex min-h-target cursor-pointer items-center justify-between gap-3 px-3 py-2 text-lg font-bold">
                <span className="min-w-0 break-words">
                  <HighlightedText text={group.category} query={query} />
                </span>
                {marked > 0 && <span className="shrink-0 rounded-full bg-soft px-2 text-base font-semibold">{marked === 1 ? text.groupCountOne : text.groupCount.replace("{count}", String(marked))}</span>}
              </summary>
              <fieldset className="flex flex-col gap-2 px-3 pb-3">
                <legend className="sr-only">{group.category}</legend>
                {group.skills.map((skill) => {
                  const checked = chosen.includes(skill.id);
                  const alias = matches.get(skill.id)?.alias ?? null;
                  return (
                    <label
                      key={skill.id}
                      hidden={!matches.get(skill.id)?.found}
                      className="flex min-h-target cursor-pointer items-center gap-3 rounded-control border-2 border-field bg-surface px-3 py-2 text-lg has-checked:border-primary-ink has-checked:bg-soft has-[:disabled]:opacity-50"
                    >
                      <input
                        type="checkbox"
                        name="habilidade"
                        value={skill.id}
                        checked={checked}
                        disabled={!checked && full}
                        onChange={(event) => toggle(skill.id, event.target.checked)}
                        className="size-6 shrink-0 accent-primary"
                      />
                      <span className="flex min-w-0 flex-col break-words">
                        <span>
                          <HighlightedText text={skill.name} query={query} />
                        </span>
                        {alias && (
                          <span className="text-base text-ink-muted">
                            {text.foundBy} <HighlightedText text={alias} query={query} />
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </fieldset>
            </details>
          );
        })}
      </div>

      <div className="sticky bottom-0 z-10 -mx-4 flex flex-col gap-2 border-t border-line bg-surface px-4 py-3 sm:static sm:mx-0 sm:border-0 sm:px-0 sm:py-0">
        {dirty && (
          <p role="status" className="text-base font-semibold text-warning" data-testid="skills-unsaved">
            {text.unsaved}
          </p>
        )}
        <button type="submit" disabled={pending} onClick={keepDraft} className={buttonClass("primary", "lg")}>
          {text.saveButton}
        </button>
      </div>
    </div>
  );
}
