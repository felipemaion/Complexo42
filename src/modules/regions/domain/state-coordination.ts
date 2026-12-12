// Coordenação estadual pelo mapa do Brasil (#541): a nacional escolhe o estado e nomeia ou retira quem o coordena (o
// papel de gestor na unidade do estado). Vai ao navegador: só regras puras, nada de servidor. Na URL, só a sigla e o
// código do aviso (nada de dado pessoal).
import { z } from "zod";
import { normalizeEmail, type CoordinatorError } from "./regions";

export const STATES_PATH = "/coordenacao/estados";
export const STATE_COORDINATION_FIELDS = { state: "estado", email: "email", assignment: "atribuicao", code: "uf" } as const;

/** `grantedAt` em ISO, como vem do banco; a tela formata a data. `homeState`: a UF do perfil, se a RLS a mostra. */
export type StateCoordinator = { assignmentId: string; name: string | null; grantedAt: string; homeState: string | null };
export type StateCoordination = { id: string; code: string; name: string; coordinators: StateCoordinator[] };

type FormFields = { get(name: string): unknown };

const STATE_CODE = /^[A-Z]{2}$/;
const uuid = z.uuid();

/** Sigla de UF: a única coisa do mapa que entra num seletor CSS ou na URL. */
export function isStateCode(value: unknown): value is string {
  return typeof value === "string" && STATE_CODE.test(value);
}

/** S4: a etiqueta "mora em outro estado" só aparece quando a UF de casa é conhecida e é outra. */
export function livesOutside(homeState: string | null, code: string): boolean {
  return homeState !== null && homeState !== code;
}

export function parseStateCoordinatorRequest(
  form: FormFields,
): { ok: true; request: { email: string; stateId: string } } | { ok: false; error: CoordinatorError } {
  const raw = form.get(STATE_COORDINATION_FIELDS.email);
  const email = typeof raw === "string" ? normalizeEmail(raw) : null;
  if (!email) return { ok: false, error: "invalid_email" };
  const stateId = uuid.safeParse(form.get(STATE_COORDINATION_FIELDS.state));
  if (!stateId.success) return { ok: false, error: "failed" };
  return { ok: true, request: { email, stateId: stateId.data } };
}

/** A atribuição a retirar e a sigla para voltar ao mesmo estado (sigla inválida só some). */
export function parseStateRevokeRequest(form: FormFields): { assignmentId: string; code: string | null } | null {
  const assignment = uuid.safeParse(form.get(STATE_COORDINATION_FIELDS.assignment));
  if (!assignment.success) return null;
  const code = form.get(STATE_COORDINATION_FIELDS.code);
  return { assignmentId: assignment.data, code: isStateCode(code) ? code : null };
}

export function statesHref(code: string | null, notice: Record<string, string> = {}): string {
  const params = new URLSearchParams();
  if (isStateCode(code)) params.set(STATE_COORDINATION_FIELDS.code, code);
  for (const [key, value] of Object.entries(notice)) params.set(key, value);
  const query = params.toString();
  return query ? `${STATES_PATH}?${query}` : STATES_PATH;
}

export function coordinationCounts(states: readonly StateCoordination[]): { with: number; without: number } {
  const covered = states.filter((state) => state.coordinators.length > 0).length;
  return { with: covered, without: states.length - covered };
}

/**
 * O CSS do mapa: todo estado contornado com a cor de campo (4,9:1 contra o cartão; a borda padrão some no tema escuro),
 * os com coordenação pintados e o escolhido com contorno grosso. Sigla inválida nunca entra no seletor.
 */
export function brazilMapCss(scope: string, covered: readonly string[], selected: string | null): string {
  const path = (code: string) => `${scope} path[data-code="${code}"]`;
  const codes = covered.filter(isStateCode);
  return [
    `${scope} path{stroke:var(--color-field);stroke-width:1}`,
    codes.length > 0 ? `${codes.map(path).join(",")}{fill:var(--color-primary)}` : "",
    isStateCode(selected) ? `${path(selected)}{stroke:var(--color-ink);stroke-width:3}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
