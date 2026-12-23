// Pedido de remanejamento pelo coordenador regional (#753, ADR 0028 §7): o formulário, os erros do banco e os endereços.
// Quem pede e quem decide é do banco; aqui só a forma.
import { z } from "zod";
import { relocateErrorOf, type RelocateError, type RelocationRole } from "./relocation";

export const RELOCATION_REQUESTS_PATH = "/coordenacao/remanejamentos";
export const RELOCATION_REQUEST_FIELDS = { person: "pessoa", to: "para", reason: "motivo", note: "outro", request: "pedido" } as const;

/** Lista fechada, a mesma do `check` de `relocation_requests.reason`; `other` leva um texto curto, sem dado pessoal. */
export const relocationReasons = ["house_balance", "team_size", "proximity", "person_asked", "other"] as const;
export type RelocationReason = (typeof relocationReasons)[number];
/** O tamanho do texto de `other`, o mesmo do banco. */
export const relocationNoteLength = { min: 3, max: 120 } as const;
export const relocationRequestStatuses = ["pending", "approved", "refused", "cancelled", "expired", "closed"] as const;
export type RelocationRequestStatus = (typeof relocationRequestStatuses)[number];

/** `exists`: já há um pendente para a pessoa; `closed`: o pedido já foi encerrado. */
export type RelocationRequestError = RelocateError | "exists" | "closed";
export const relocationRequestErrors: readonly RelocationRequestError[] = ["forbidden", "invalid", "role", "failed", "exists", "closed"];
export const relocationRequestDone = ["requested", "cancelled", "approved", "refused"] as const;
export type RelocationRequestDone = (typeof relocationRequestDone)[number];
export type RelocationRequestResult = { ok: true } | { ok: false; error: RelocationRequestError; role?: RelocationRole };

const target = { person: z.uuid(), to: z.uuid() };
const note = z.string().trim().min(relocationNoteLength.min).max(relocationNoteLength.max).regex(/^\P{Cc}+$/u);
const requestForm = z.discriminatedUnion("reason", [
  z.object({ ...target, reason: z.literal("other"), note }),
  // O texto escrito e depois trocado por um motivo da lista é ignorado.
  z.object({ ...target, reason: z.enum(relocationReasons).exclude(["other"]), note: z.unknown().transform(() => null) }),
]);
export type RelocationRequestForm = z.infer<typeof requestForm>;

export function parseRelocationRequestForm(form: FormData): RelocationRequestForm | null {
  const { person, to, reason, note: noteField } = RELOCATION_REQUEST_FIELDS;
  const parsed = requestForm.safeParse({ person: form.get(person), to: form.get(to), reason: form.get(reason), note: form.get(noteField) });
  return parsed.success ? parsed.data : null;
}

/** O id do pedido num formulário ou na URL; nulo se não tem a forma de id. */
export function parseRequestId(value: unknown): string | null {
  const parsed = z.uuid().safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function relocationRequestErrorOf(error: unknown): { error: RelocationRequestError; role?: RelocationRole } {
  const { code, message } = (typeof error === "object" && error !== null ? error : {}) as { code?: unknown; message?: unknown };
  if (code === "PT409") return { error: message === "relocation_request_exists" ? "exists" : "closed" };
  return relocateErrorOf(error);
}

export const relocationRequestPath = (person: string): string => `/coordenacao/pessoas/${person}/pedir-remanejamento`;

/** A tela do pedido, com o erro da gravação. */
export function relocationRequestErrorHref(person: string, error: RelocationRequestError, role?: RelocationRole): string {
  return `${relocationRequestPath(person)}?${new URLSearchParams({ erro: error, ...(role && { papel: role }) })}`;
}

/** A lista dos pedidos, com o resultado da última ação. */
export function relocationRequestsHref(result: { done: RelocationRequestDone } | { error: RelocationRequestError }): string {
  return `${RELOCATION_REQUESTS_PATH}?${"done" in result ? `feito=${result.done}` : `erro=${result.error}`}`;
}
