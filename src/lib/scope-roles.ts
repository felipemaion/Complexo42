/**
 * Os papéis de escopo como o banco os vê (`app.effective_scopes`, #582): monitor e gestor, e o coordenador de casa
 * de uma região, que é também monitor dela. Só conforto (R15) para as telas que listam o que a pessoa coordena;
 * quem decide é o banco. As leituras de `role_assignments` pedem estes papéis e o tipo da unidade.
 */
export const scopeRoleNames = ["monitor", "manager", "house_coordinator"] as const;

/** O papel efetivo de uma linha: `monitor`, `manager` ou nenhum (coordenador de casa fora de região, papel sem escopo). */
export function effectiveScopeRole(role: string, unitTypeKey: string): "monitor" | "manager" | null {
  if (role === "monitor" || role === "manager") return role;
  if (role === "house_coordinator" && unitTypeKey === "region") return "monitor";
  return null;
}
