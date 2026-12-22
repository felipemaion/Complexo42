// Remanejamento entre regionais e entre estados (#743, ADR 0028): a forma das opções da tela, o formulário e os
// erros de `relocate_person`. Só o código curto do erro e o papel (de uma lista fechada) chegam à tela.
import { z } from "zod";

export const RELOCATION_FIELDS = { person: "pessoa", to: "para" } as const;
export const relocationRoles = ["monitor", "manager", "spokesperson", "tech_admin", "house_coordinator"] as const;
export type RelocationRole = (typeof relocationRoles)[number];
export type RelocateError = "forbidden" | "invalid" | "role" | "failed";
export type RelocateResult = { ok: true } | { ok: false; error: RelocateError; role?: RelocationRole };

export const targetRow = z.object({ id: z.string(), name: z.string(), state: z.string(), is_state: z.boolean() });
export type TargetRow = z.infer<typeof targetRow>;
export type RelocationTarget = { id: string; name: string; isState: boolean };
export type RelocationGroup = { state: string; targets: RelocationTarget[] };

/** Os destinos agrupados por estado, na ordem do banco (estado, depois as regiões por nome). */
export function groupTargets(rows: readonly TargetRow[]): RelocationGroup[] {
  const groups = new Map<string, RelocationTarget[]>();
  for (const row of rows) {
    const list = groups.get(row.state) ?? [];
    list.push({ id: row.id, name: row.name, isState: row.is_state });
    groups.set(row.state, list);
  }
  return [...groups].map(([state, targets]) => ({ state, targets }));
}

const uuid = z.uuid();

export function parseRelocateForm(form: FormData): { person: string; to: string } | null {
  const person = uuid.safeParse(form.get(RELOCATION_FIELDS.person));
  const to = uuid.safeParse(form.get(RELOCATION_FIELDS.to));
  return person.success && to.success ? { person: person.data, to: to.data } : null;
}

const isRole = (value: string): value is RelocationRole => (relocationRoles as readonly string[]).includes(value);

/** O erro do banco no vocabulário da tela; o papel só se for um dos conhecidos. */
export function relocateErrorOf(error: unknown): { error: RelocateError; role?: RelocationRole } {
  const { code, message } = (typeof error === "object" && error !== null ? error : {}) as { code?: unknown; message?: unknown };
  if (code === "42501") return { error: "forbidden" };
  if (code === "22023") {
    const role = typeof message === "string" && message.startsWith("role_at_origin:") ? message.slice("role_at_origin:".length) : null;
    if (role === null) return { error: "invalid" };
    return isRole(role) ? { error: "role", role } : { error: "role" };
  }
  return { error: "failed" };
}

export const relocationPath = (person: string) => `/coordenacao/pessoas/${person}/remanejar`;

/** O endereço da tela: com o destino escolhido (a confirmação), com o pedido a aprovar (#753) ou com o resultado da gravação. */
export function relocationHref(person: string, state: { to?: string; request?: string; result?: "ok" | RelocateError; role?: RelocationRole }): string {
  const params = new URLSearchParams();
  if (state.request) params.set("pedido", state.request);
  if (state.to) params.set(RELOCATION_FIELDS.to, state.to);
  if (state.result === "ok") params.set("ok", "1");
  else if (state.result) params.set("erro", state.result);
  if (state.role) params.set("papel", state.role);
  const query = params.toString();
  return query ? `${relocationPath(person)}?${query}` : relocationPath(person);
}
