// Pedido de contato entre colegas de equipe (#534). Regras puras da tela: a leitura do que o banco devolve
// (`contact_request_state` e as linhas de `contact_requests`, que só o dono lê) e do formulário, e o que a tela mostra.
// Quem decide é o banco (R15). Recusa silenciosa: para quem pediu, o banco já devolve recusado como `pending`.
import { z } from "zod";
import { contactKinds, type ContactKind } from "./contact";

/** O prazo de um pedido não liberado (o mesmo de `app.contact_request_window`): 7 dias. */
export const contactRequestWindowMs = 7 * 24 * 60 * 60 * 1000;

export const contactRequestStates = ["none", "pending", "granted", "not_granted"] as const;
export type ContactRequestStateName = (typeof contactRequestStates)[number];

/**
 * O que quem pede sabe do seu pedido a uma pessoa. `retryAt`: no "não liberado" ainda no prazo do próprio pedido, a partir
 * de quando dá para pedir de novo (ISO); nos outros estados, `null`.
 */
export type ContactRequestState = { state: ContactRequestStateName; kinds: ContactKind[]; canRequest: boolean; retryAt: string | null };

const kindList = z.array(z.enum(contactKinds));
const stateRow = z.object({
  state: z.enum(contactRequestStates),
  kinds: kindList,
  can_request: z.boolean(),
  retry_at: z.string().min(1).nullable(),
});

/** A linha de `contact_request_state`. Fora do formato: `null`, e a tela não mostra o cartão. */
export function parseContactRequestState(raw: unknown): ContactRequestState | null {
  const row = stateRow.safeParse(Array.isArray(raw) ? raw[0] : raw);
  if (!row.success) return null;
  return { state: row.data.state, kinds: row.data.kinds, canRequest: row.data.can_request, retryAt: row.data.retry_at };
}

/** O cartão "Pedir contato" no perfil do colega. `null`: não mostra (não é colega e nunca pediu). */
export type RequestCardView =
  | { status: "none" | "pending"; button: "request" | null }
  | { status: "not_granted"; button: "again" | null; retryAt: string | null }
  | { status: "granted"; button: null; kinds: ContactKind[] };

export function requestCardView(state: ContactRequestState): RequestCardView | null {
  switch (state.state) {
    case "none":
      return state.canRequest ? { status: "none", button: "request" } : null;
    case "pending":
      return { status: "pending", button: null };
    case "granted":
      return { status: "granted", button: null, kinds: state.kinds };
    case "not_granted":
      // Ainda no prazo do pedido original: sem botão, e o cartão diz a partir de quando dá para pedir de novo.
      return state.canRequest ? { status: "not_granted", button: "again", retryAt: null } : { status: "not_granted", button: null, retryAt: state.retryAt };
  }
}

const saoPauloParts = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
  hourCycle: "h23",
});
const longDate = new Intl.DateTimeFormat("pt-BR", { dateStyle: "long", timeZone: "UTC" });

/**
 * A data de "pode pedir de novo a partir de": dia, mês por extenso e ano, no horário de Brasília. `retry_at` é a hora do
 * pedido + 7 dias; para "a partir de <dia>" valer o dia inteiro, uma hora que não seja 00:00 em Brasília vai para o dia
 * seguinte (pedido às 19h59 do dia 11 → pode pedir de novo às 19h59 do dia 18 → "a partir de 19 de dezembro").
 */
export function formatRetryDate(iso: string): string {
  const instant = new Date(iso);
  const parts = saoPauloParts.formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const midnight = part("hour") === 0 && part("minute") === 0 && part("second") === 0 && instant.getUTCMilliseconds() === 0;
  const day = Date.UTC(part("year"), part("month") - 1, part("day") + (midnight ? 0 : 1));
  return longDate.format(new Date(day));
}

/** "WhatsApp, redes sociais e e-mail", sempre na ordem fixa dos tipos. */
export function describeKinds(kinds: readonly ContactKind[], labels: Record<ContactKind, string>, and: string): string {
  const names = contactKinds.filter((k) => kinds.includes(k)).map((k) => labels[k]);
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} ${and} ${names.at(-1)}`;
}

/** A decisão do dono, lida do formulário (`pedido`, `decisao` = liberar|recusar, `tipo` repetido). */
export type ContactRequestDecision = { id: string; grant: boolean; kinds: ContactKind[] };

const decisionSchema = z.object({
  id: z.guid(),
  decision: z.enum(["liberar", "recusar"]),
  kinds: kindList,
});

export function parseContactRequestDecision(form: FormData): ContactRequestDecision | null {
  const parsed = decisionSchema.safeParse({ id: form.get("pedido"), decision: form.get("decisao"), kinds: form.getAll("tipo") });
  if (!parsed.success) return null;
  const grant = parsed.data.decision === "liberar";
  return { id: parsed.data.id, grant, kinds: grant ? contactKinds.filter((k) => parsed.data.kinds.includes(k)) : [] };
}

/** Um pedido recebido, como o dono lê da tabela (RLS: só os dele). */
export type ReceivedRequest = { id: string; requesterId: string; status: "pending" | "granted"; kinds: ContactKind[]; createdAt: string };

const receivedRows = z.array(
  z.object({
    id: z.guid(),
    requester_id: z.guid(),
    status: z.enum(["pending", "granted"]),
    kinds: kindList,
    created_at: z.string().min(1),
  }),
);

/** As linhas lidas, do mais novo para o mais antigo. Fora do formato: lista vazia. */
export function parseReceivedRequests(raw: unknown): ReceivedRequest[] {
  const rows = receivedRows.safeParse(raw ?? []);
  if (!rows.success) return [];
  return rows.data
    .map((r) => ({ id: r.id, requesterId: r.requester_id, status: r.status, kinds: r.kinds, createdAt: r.created_at }))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** Liberado vale até ser revogado; pendente só dentro do prazo (depois expira e não se decide mais). */
export function isLiveReceivedRequest(request: ReceivedRequest, now: Date): boolean {
  return request.status === "granted" || Date.parse(request.createdAt) > now.getTime() - contactRequestWindowMs;
}

/** Resultado das ações do dono, no parâmetro da tela "Quem vê meu contato". */
export const CONTACT_REQUEST_OUTCOME_PARAM = "pedido";
export const contactRequestOutcomes = ["liberado", "recusado", "revogado", "sem-tipo", "erro"] as const;
export type ContactRequestOutcome = (typeof contactRequestOutcomes)[number];

export function parseContactRequestOutcome(raw: unknown): ContactRequestOutcome | null {
  return (contactRequestOutcomes as readonly unknown[]).includes(raw) ? (raw as ContactRequestOutcome) : null;
}

/** Resultado do "Pedir contato", no parâmetro do perfil do colega. */
export const REQUEST_SENT_PARAM = "contato";
export const requestSentOutcomes = ["pedido", "erro"] as const;
export type RequestSentOutcome = (typeof requestSentOutcomes)[number];

export function parseRequestSentOutcome(raw: unknown): RequestSentOutcome | null {
  return (requestSentOutcomes as readonly unknown[]).includes(raw) ? (raw as RequestSentOutcome) : null;
}
