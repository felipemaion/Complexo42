// Formulários de equipe (#28). Funções puras: conferem a forma antes de ir ao banco, que repete as regras
// (`create_team`: nome de 2 a 80 letras sem caractere de controle ou invisível; `add_team_members`: até 200 pessoas).
export type TeamNameResult = { ok: true; name: string } | { ok: false; error: "invalid" };
export type ProfileIdsResult = { ok: true; ids: string[] } | { ok: false; error: "invalid" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Mesmo conjunto de `create_team`: controle, soft hyphen, zero-width, marcas de direção e isolates.
const HIDDEN = /[\p{Cc}­​-‏‪-‮⁠-⁤⁦-⁩﻿]/u;

export function isUuid(raw: unknown): raw is string {
  return typeof raw === "string" && UUID.test(raw);
}

/** O teto provisório de membros por equipe (#28). Único lugar: vai como `p_max` ao `add_team_members` e vira "vagas" na tela. */
export const teamMaxMembers = 100;

/** Vagas que restam na equipe com `memberCount` membros vigentes; nunca negativo. */
export function teamVacancies(memberCount: number): number {
  return Math.max(0, teamMaxMembers - memberCount);
}

/** O teto de pessoas por pedido de `add_team_members`. */
export const maxProfilesPerRequest = 200;

export function parseTeamName(raw: unknown): TeamNameResult {
  if (typeof raw !== "string") return { ok: false, error: "invalid" };
  const name = raw.trim();
  if (name.length < 2 || name.length > 80 || HIDDEN.test(name)) return { ok: false, error: "invalid" };
  return { ok: true, name };
}

/** Os ids marcados no formulário (`pessoa`, repetido): sem repetição, em minúsculas, de 1 a 200. */
export function parseProfileIds(raw: readonly unknown[]): ProfileIdsResult {
  const ids = new Set<string>();
  for (const value of raw) {
    if (typeof value !== "string" || !UUID.test(value)) return { ok: false, error: "invalid" };
    ids.add(value.toLowerCase());
  }
  if (ids.size === 0 || ids.size > maxProfilesPerRequest) return { ok: false, error: "invalid" };
  return { ok: true, ids: [...ids] };
}
