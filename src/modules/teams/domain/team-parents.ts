/** Um papel de coordenação de quem está logado, pelo caminho da unidade (ltree, como texto). */
export type ScopeRole = { readonly role: "monitor" | "manager"; readonly path: string };

/** A unidade candidata a pai de equipe: caminho, pai (nulo na raiz) e UF (só na unidade de estado). */
export type ParentCandidate = { readonly path: string; readonly parentId: string | null; readonly stateCode: string | null };

const isAtOrBelow = (path: string, scope: string): boolean => path === scope || path.startsWith(`${scope}.`);

/**
 * Espelha `app.can_create_team_under` (ADR 0020 §6), só para a tela não oferecer o que o banco recusa (R15): na raiz,
 * só o gestor da própria raiz; no estado, só gestor do estado ou acima; na região, quem a coordena.
 */
export function canCreateTeamUnder(unit: ParentCandidate, roles: readonly ScopeRole[]): boolean {
  const covering = roles.filter((scope) => isAtOrBelow(unit.path, scope.path));
  if (unit.parentId === null) return covering.some((scope) => scope.role === "manager" && scope.path === unit.path);
  if (unit.stateCode !== null) return covering.some((scope) => scope.role === "manager");
  return covering.length > 0;
}
