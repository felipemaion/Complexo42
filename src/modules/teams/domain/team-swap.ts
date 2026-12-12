// Pedido de troca de equipe (#607): o que vem do banco (`my_team_swap`, `team_swaps_to_decide`) e o que vem dos
// formulários, conferidos antes de qualquer chamada. As regras (janela, opções, quem decide) ficam no banco (R15).
import { z } from "zod";
import { lookupOwn } from "@/lib/lookup-own";

export const TEAM_SWAP_STATUSES = ["pending", "approved", "moved", "refused", "cancelled", "expired", "closed"] as const;
export type TeamSwapStatus = (typeof TEAM_SWAP_STATUSES)[number];

/** O valor do rádio "qualquer outra equipe" (nunca um id). */
export const ANY_TEAM = "qualquer";

export type TeamRef = { id: string; name: string };
export type MySwapRequest = {
  id: string;
  status: TeamSwapStatus;
  fromTeamName: string;
  toTeamId: string | null;
  toTeamName: string | null;
  createdAt: string;
  closedAt: string | null;
};
export type MyTeamSwap = {
  windowOpen: boolean;
  /** O último dia da janela, no automático (AAAA-MM-DD); aberta à mão, nulo. */
  windowUntil: string | null;
  team: TeamRef | null;
  options: TeamRef[];
  request: MySwapRequest | null;
};

const teamRef = z.object({ id: z.guid(), name: z.string() });
const mySwap = z.object({
  window_open: z.boolean(),
  window_until: z.iso.date().nullable(),
  team: teamRef.nullable(),
  options: z.array(teamRef),
  request: z
    .object({
      id: z.guid(),
      status: z.enum(TEAM_SWAP_STATUSES),
      from_team_name: z.string(),
      to_team_id: z.guid().nullable(),
      to_team_name: z.string().nullable(),
      created_at: z.string(),
      closed_at: z.string().nullable(),
    })
    .nullable(),
});

/** O estado do membro. Nulo: não é membro ativo, ou a resposta veio num formato inesperado. */
export function parseMyTeamSwap(data: unknown): MyTeamSwap | null {
  const parsed = mySwap.safeParse(data);
  if (!parsed.success) return null;
  const { request } = parsed.data;
  return {
    windowOpen: parsed.data.window_open,
    windowUntil: parsed.data.window_until,
    team: parsed.data.team,
    options: parsed.data.options,
    request:
      request === null
        ? null
        : {
            id: request.id,
            status: request.status,
            fromTeamName: request.from_team_name,
            toTeamId: request.to_team_id,
            toTeamName: request.to_team_name,
            createdAt: request.created_at,
            closedAt: request.closed_at,
          },
  };
}

export type TeamSwapQueueRow = {
  id: string;
  profileId: string;
  fromTeamId: string;
  fromTeamName: string;
  toTeamId: string | null;
  toTeamName: string | null;
  createdAt: string;
};

const queueRows = z.array(
  z.object({
    id: z.guid(),
    profile_id: z.guid(),
    from_team_id: z.guid(),
    from_team_name: z.string(),
    to_team_id: z.guid().nullable(),
    to_team_name: z.string().nullable(),
    created_at: z.string(),
  }),
);

/** A fila da coordenação. Nulo: formato inesperado. */
export function parseTeamSwapQueue(data: unknown): TeamSwapQueueRow[] | null {
  const parsed = queueRows.safeParse(data);
  if (!parsed.success) return null;
  return parsed.data.map((row) => ({
    id: row.id,
    profileId: row.profile_id,
    fromTeamId: row.from_team_id,
    fromTeamName: row.from_team_name,
    toTeamId: row.to_team_id,
    toTeamName: row.to_team_name,
    createdAt: row.created_at,
  }));
}

/** O rádio do pedido: uma equipe (id) ou "qualquer outra" (nulo). Sem escolha ou texto livre: inválido. */
export function parseSwapRequestForm(value: unknown): { ok: true; teamId: string | null } | { ok: false } {
  if (value === ANY_TEAM) return { ok: true, teamId: null };
  const id = z.guid().safeParse(value);
  return id.success ? { ok: true, teamId: id.data.toLowerCase() } : { ok: false };
}

export type SwapAction = "approve" | "move" | "refuse";
export type SwapDecision = { requestId: string; action: SwapAction; teamId: string | null };

const actionByField: Record<string, SwapAction> = { aprovar: "approve", mover: "move", recusar: "refuse" };

/** A decisão da coordenação: `pedido`, `acao` (aprovar, mover, recusar) e, para mover, `destino`. Inválida: nulo. */
export function parseSwapDecisionForm(get: (key: string) => unknown): SwapDecision | null {
  const requestId = z.guid().safeParse(get("pedido"));
  const field = get("acao");
  const action = typeof field === "string" ? lookupOwn(actionByField, field) : undefined;
  if (!requestId.success || !action) return null;
  if (action !== "move") return { requestId: requestId.data.toLowerCase(), action, teamId: null };
  const teamId = z.guid().safeParse(get("destino"));
  return teamId.success ? { requestId: requestId.data.toLowerCase(), action, teamId: teamId.data.toLowerCase() } : null;
}

export type TeamSwapError = "window_closed" | "unavailable" | "exists" | "closed" | "invalid" | "failed";

const errorByCode: Record<string, TeamSwapError> = { C7605: "window_closed", PT422: "unavailable", "22023": "invalid" };

/** O motivo pela resposta do banco. PT409 quer dizer "já há pedido aberto" ao pedir e "já decidido" ao decidir. */
export function teamSwapErrorOf(error: unknown, conflict: "exists" | "closed"): TeamSwapError {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  if (code === "PT409") return conflict;
  return (typeof code === "string" ? lookupOwn(errorByCode, code) : undefined) ?? "failed";
}

const brasilia = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" });

/** A data para a tela: dia (AAAA-MM-DD) como está; momento, no fuso de Brasília. Inválida: vazio. */
/** Dia e mês (DD/MM) de uma data simples, para o "até" da janela; vazio se não for data. */
export function swapDayMonth(value: string): string {
  const day = /^\d{4}-(\d{2})-(\d{2})$/.exec(value);
  return day ? `${day[2]}/${day[1]}` : "";
}

export function swapDay(value: string): string {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (day) return `${day[3]}/${day[2]}/${day[1]}`;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : brasilia.format(date);
}
