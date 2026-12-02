/**
 * Tela de papéis da coordenação (#22, ADR 0002). Funções puras: campos do formulário, leitura
 * dos pedidos e o que a tela mostra. **O filtro de unidades e de linhas é só conforto (R15):**
 * quem decide é o banco (`grant_role_by_email` com `app.can_grant_role`; a revogação pela RLS de
 * `role_assignments` com `app.can_revoke_role`). Esconder uma opção não protege nada.
 */
import { z } from "zod";
import { normalizeAllowlistEmail } from "./allowlist-csv";

export const ROLE_GRANTS_PATH = "/coordenacao/papeis";

export const ROLE_GRANT_FIELDS = { email: "email", role: "papel", unit: "unidade" } as const;
export const ROLE_REVOKE_FIELD = "atribuicao";

/** Papéis de território que se dão por esta tela; o coordenador de casa segue pelas telas da casa (ADR 0011). */
export const grantableRoles = ["monitor", "manager", "spokesperson"] as const;
export type GrantableRole = (typeof grantableRoles)[number];

export type RoleGrantRequest = {
  /** Já normalizado (minúsculas, sem espaços). */
  email: string;
  role: GrantableRole;
  unitId: string;
};

export const roleGrantErrors = ["invalid_email", "invalid_role", "invalid_unit", "forbidden", "rate_limited", "failed"] as const;
export type RoleGrantError = (typeof roleGrantErrors)[number];

/** `done` é neutro: não diz se o e-mail tem conta nem se o papel foi dado (o banco também não). */
export type RoleGrantState = { status: "idle" } | { status: "done" } | { status: "error"; error: RoleGrantError };

export type ScopeUnit = { id: string; name: string; path: string };

export type ScopedRole = {
  id: string;
  profileId: string;
  role: GrantableRole;
  grantedBy: string | null;
  unitId: string;
  unitPath: string;
  grantedAt: string;
};

type FormFields = { get(name: string): unknown };

const uuid = z.uuid();

export function parseRoleGrantRequest(form: FormFields): { ok: true; request: RoleGrantRequest } | { ok: false; error: RoleGrantError } {
  const rawEmail = form.get(ROLE_GRANT_FIELDS.email);
  const email = typeof rawEmail === "string" ? normalizeAllowlistEmail(rawEmail) : null;
  if (!email) return { ok: false, error: "invalid_email" };
  const role = grantableRoles.find((known) => known === form.get(ROLE_GRANT_FIELDS.role));
  if (!role) return { ok: false, error: "invalid_role" };
  const unitId = uuid.safeParse(form.get(ROLE_GRANT_FIELDS.unit));
  if (!unitId.success) return { ok: false, error: "invalid_unit" };
  return { ok: true, request: { email, role, unitId: unitId.data } };
}

/** Id da atribuição a revogar, ou nulo se o pedido não traz um id. */
export function parseRoleRevokeRequest(form: FormFields): string | null {
  const id = uuid.safeParse(form.get(ROLE_REVOKE_FIELD));
  return id.success ? id.data : null;
}

/** `path` está estritamente abaixo de `root` (caminho ltree: `br.sp` está abaixo de `br`, `br.spx` não está abaixo de `br.sp`). */
function isStrictlyBelow(path: string, root: string): boolean {
  return path.startsWith(`${root}.`);
}

/** Unidades onde o gestor pode conceder: estritamente abaixo de uma unidade onde ele é gestor (ADR 0002, regra 1). */
export function grantableUnits(units: readonly ScopeUnit[], managerPaths: readonly string[]): ScopeUnit[] {
  return units.filter((unit) => managerPaths.some((root) => isStrictlyBelow(unit.path, root)));
}

/** Nome da unidade com os ancestrais conhecidos, sem a raiz (que é a mesma para todos): "São Paulo › ABC". */
export function unitTrail(units: readonly ScopeUnit[], path: string): string {
  const byPath = new Map(units.map((unit) => [unit.path, unit.name]));
  const labels = path.split(".");
  const prefixes = labels.map((_, index) => labels.slice(0, index + 1).join("."));
  const withoutRoot = prefixes.length > 1 ? prefixes.slice(1) : prefixes;
  return withoutRoot
    .map((prefix) => byPath.get(prefix))
    .filter((name): name is string => name !== undefined)
    .join(" › ");
}

/**
 * Papéis que a tela lista: os que o gestor pode revogar (ADR 0002, regra 1: quem concedeu, ou um
 * gestor acima da unidade). Os da própria pessoa logada ficam de fora.
 */
export function rolesInScope(rows: readonly ScopedRole[], scope: { userId: string; managerPaths: readonly string[] }): ScopedRole[] {
  return rows.filter(
    (row) =>
      row.profileId !== scope.userId &&
      (row.grantedBy === scope.userId || scope.managerPaths.some((root) => isStrictlyBelow(row.unitPath, root))),
  );
}
