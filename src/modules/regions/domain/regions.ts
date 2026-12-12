/**
 * Tela das regiões da coordenação estadual (#528, ADR 0020). Funções puras: quais estados mostrar, os links e a leitura
 * dos pedidos. **Filtrar é só conforto (R15):** quem decide é o banco (`create_region` e `set_region_coverage` com a regra
 * de `app.can_set_coverage`; o papel de coordenador pelo `grant_role_by_email`, com `app.can_grant_role`).
 */
import { z } from "zod";

export const REGIONS_PATH = "/coordenacao/regioes";

export const REGION_FIELDS = { state: "estado", region: "regiao", name: "nome", email: "email" } as const;

/** Os mesmos limites de `create_region` (#528). */
export const regionNameLengthChars = { min: 2, max: 80 } as const;

export type StateUnit = { id: string; name: string; path: string };

export const createRegionErrors = ["invalid_name", "name_taken", "forbidden", "failed"] as const;
export type CreateRegionError = (typeof createRegionErrors)[number];

/** `self`: a pessoa digitou o próprio e-mail. O banco recusa de forma neutra; a tela só explica o caminho (#528). */
export const coordinatorErrors = ["invalid_email", "self", "forbidden", "rate_limited", "failed"] as const;
export type CoordinatorError = (typeof coordinatorErrors)[number];

/** `done` é neutro, como na tela de papéis: não diz se o e-mail tem conta nem se o papel foi dado. */
export type CoordinatorState = { status: "idle" } | { status: "done" } | { status: "error"; error: CoordinatorError };

type FormFields = { get(name: string): unknown };

const uuid = z.uuid();
/** O mesmo teto de e-mail da tela de papéis (RFC 5321). Este módulo vai ao navegador: não importa o `access`, que é do servidor. */
const emailSchema = z.email().max(254);

export function normalizeEmail(raw: string): string | null {
  const parsed = emailSchema.safeParse(raw.trim().toLowerCase());
  return parsed.success ? parsed.data : null;
}

/** Estados que a pessoa redesenha: os que estão no caminho de onde ela é gestora, ou abaixo (a nacional vê todos). */
export function coverageStates(states: readonly StateUnit[], managerPaths: readonly string[]): StateUnit[] {
  return states.filter((state) => managerPaths.some((root) => state.path === root || state.path.startsWith(`${root}.`)));
}

/** Tamanho em code points, como o `char_length` do banco (um emoji conta 1, não 2). */
export function regionNameLength(name: string): number {
  return [...name].length;
}

/** Só ids na URL (nada de dado pessoal). */
export function regionsHref(stateId: string, regionId?: string): string {
  const params = new URLSearchParams({ [REGION_FIELDS.state]: stateId });
  if (regionId) params.set(REGION_FIELDS.region, regionId);
  return `${REGIONS_PATH}?${params.toString()}`;
}

/** Volta à tela com o código do erro; o estado só se veio no pedido (sem ele, a URL continua válida). */
export function regionsErrorHref(stateId: unknown, error: CreateRegionError): string {
  const params = new URLSearchParams();
  if (typeof stateId === "string" && stateId) params.set(REGION_FIELDS.state, stateId);
  params.set("erro", error);
  return `${REGIONS_PATH}?${params.toString()}`;
}

export function parseCreateRegionRequest(
  form: FormFields,
): { ok: true; request: { stateId: string; name: string } } | { ok: false; error: CreateRegionError } {
  const stateId = uuid.safeParse(form.get(REGION_FIELDS.state));
  if (!stateId.success) return { ok: false, error: "failed" };
  const raw = form.get(REGION_FIELDS.name);
  const name = typeof raw === "string" ? raw.trim() : "";
  const length = regionNameLength(name);
  if (length < regionNameLengthChars.min || length > regionNameLengthChars.max) return { ok: false, error: "invalid_name" };
  return { ok: true, request: { stateId: stateId.data, name } };
}

export function parseCoordinatorRequest(
  form: FormFields,
): { ok: true; request: { email: string; regionId: string } } | { ok: false; error: CoordinatorError } {
  const raw = form.get(REGION_FIELDS.email);
  const email = typeof raw === "string" ? normalizeEmail(raw) : null;
  if (!email) return { ok: false, error: "invalid_email" };
  const regionId = uuid.safeParse(form.get(REGION_FIELDS.region));
  if (!regionId.success) return { ok: false, error: "failed" };
  return { ok: true, request: { email, regionId: regionId.data } };
}

/** O e-mail pedido é o da própria sessão. Serve só para a mensagem: a regra continua no banco. */
export function isOwnEmail(email: string, ownEmail: string | null | undefined): boolean {
  if (!ownEmail) return false;
  return normalizeEmail(ownEmail) === email;
}
