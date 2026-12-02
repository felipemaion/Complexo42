// Navegar no catálogo de habilidades (#406): achar por nome, grupo ou sinônimo, destacar o termo no texto
// original (com acento) e agrupar. Pura: sem banco nem rede; vale igual no servidor e no navegador.
import { normalizeSkillText } from "./skill-name";

export type BrowsableSkill = { id: string; name: string; category: string; aliases: readonly string[] };
export type SkillMatch = { found: boolean; alias: string | null };
export type TextPart = { text: string; match: boolean };

/** Acha pelo nome ou grupo; senão, pelo sinônimo, e diz qual sinônimo achou (para mostrar à pessoa). */
export function matchSkill(skill: BrowsableSkill, query: string): SkillMatch {
  const term = normalizeSkillText(query);
  if (term === "") return { found: true, alias: null };
  if (normalizeSkillText(skill.name).includes(term) || normalizeSkillText(skill.category).includes(term)) return { found: true, alias: null };
  const alias = skill.aliases.find((value) => normalizeSkillText(value).includes(term));
  return alias === undefined ? { found: false, alias: null } : { found: true, alias };
}

/**
 * O texto em trechos, com os que batem com o termo marcados. A comparação é sem caixa e sem acento, mas os
 * trechos são do texto original: cada letra com as suas marcas (ç, ã) fica inteira num trecho só.
 */
export function highlightParts(text: string, query: string): TextPart[] {
  const term = normalizeSkillText(query);
  if (term === "") return [{ text, match: false }];
  const units = text.match(/\P{M}\p{M}*|\p{M}+/gu) ?? [];
  let normalized = "";
  const unitOf: number[] = [];
  units.forEach((unit, index) => {
    const plain = unit.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    normalized += plain;
    for (let i = 0; i < plain.length; i += 1) unitOf.push(index);
  });
  const marked = new Array<boolean>(units.length).fill(false);
  for (let at = normalized.indexOf(term); at !== -1; at = normalized.indexOf(term, at + term.length)) {
    const first = unitOf[at] ?? 0;
    const last = unitOf[at + term.length - 1] ?? first;
    for (let i = first; i <= last; i += 1) marked[i] = true;
  }
  const parts: TextPart[] = [];
  units.forEach((unit, index) => {
    const match = marked[index] ?? false;
    const previous = parts.at(-1);
    if (previous && previous.match === match) previous.text += unit;
    else parts.push({ text: unit, match });
  });
  return parts.length > 0 ? parts : [{ text, match: false }];
}

/** Os grupos na ordem em que aparecem (o catálogo já vem ordenado), cada um com as suas habilidades. */
export function groupSkills<T extends { category: string }>(skills: readonly T[]): { category: string; skills: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const skill of skills) {
    const list = groups.get(skill.category);
    if (list) list.push(skill);
    else groups.set(skill.category, [skill]);
  }
  return [...groups.entries()].map(([category, items]) => ({ category, skills: items }));
}

/** As escolhidas que cabem na barra (no celular) e as que ficam no "+N". */
export function splitChosen<T>(chosen: readonly T[], limit: number): { visible: T[]; hidden: T[] } {
  return { visible: chosen.slice(0, limit), hidden: chosen.slice(limit) };
}
