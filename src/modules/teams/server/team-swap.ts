// Pedido de troca de equipe no servidor (#607). Só composição: o cliente com o JWT de quem está logado (R14) chama as
// funções do banco, que decidem a janela, as opções e quem decide (R15) e auditam. Só o código curto do erro sobe;
// nada daqui vai para log além de códigos (R11).
import "server-only";
import { z } from "zod";
import { chunks, range, readAllPages } from "@/lib/read-pages";
import type { HouseClient } from "@/modules/houses";
import {
  parseMyTeamSwap,
  parseTeamSwapQueue,
  teamSwapErrorOf,
  type MyTeamSwap,
  type SwapDecision,
  type TeamSwapError,
  type TeamSwapQueueRow,
} from "../domain/team-swap";

type Decrypt = (value: string, context: { table: string; column: string; rowId: string }) => Promise<string>;
export type TeamSwapResult = { ok: true } | { ok: false; error: TeamSwapError };

/** O estado do membro; `swap` nulo para quem não é membro ativo. Falha ou formato inesperado: `ok: false`. */
export async function readMyTeamSwap(client: HouseClient): Promise<{ ok: true; swap: MyTeamSwap | null } | { ok: false }> {
  const { data, error } = await client.rpc("my_team_swap", {});
  if (error) return { ok: false };
  if (data === null) return { ok: true, swap: null };
  const swap = parseMyTeamSwap(data);
  return swap ? { ok: true, swap } : { ok: false };
}

/** Pede a troca para `teamId`, ou para qualquer outra equipe (nulo). */
export async function requestTeamSwap(client: HouseClient, teamId: string | null): Promise<TeamSwapResult> {
  if (teamId !== null && !z.guid().safeParse(teamId).success) return { ok: false, error: "invalid" };
  const { error } = await client.rpc("request_team_swap", { p_to_team: teamId });
  return error ? { ok: false, error: teamSwapErrorOf(error, "exists") } : { ok: true };
}

export async function cancelTeamSwap(client: HouseClient): Promise<TeamSwapResult> {
  const { error } = await client.rpc("cancel_team_swap", {});
  return error ? { ok: false, error: teamSwapErrorOf(error, "exists") } : { ok: true };
}

export type TeamSwapQueueItem = TeamSwapQueueRow & { /** O nome decifrado, ou nulo se não pôde ser lido. */ name: string | null };

const nameRows = z.array(z.object({ id: z.string(), display_name_enc: z.string().nullable() }));

/**
 * Os pedidos que quem chama decide, com o nome de cada pessoa. Falha: nulo. A fila vem por páginas (a função ordena
 * pela criação e pelo id) e os nomes em lotes de ids (#685): o PostgREST corta cada resposta em 1000 sem avisar.
 */
export async function readTeamSwapQueue(client: HouseClient, decrypt: Decrypt): Promise<TeamSwapQueueItem[] | null> {
  const queue = await readAllPages((from, to) => range(client.rpc("team_swaps_to_decide", {}), from, to));
  const rows = queue.error ? null : parseTeamSwapQueue(queue.data ?? []);
  if (!rows) return null;
  if (rows.length === 0) return [];
  const lots = await Promise.all(
    chunks([...new Set(rows.map((row) => row.profileId))]).map(async (ids) => {
      const people = await client.from("profiles").select("id,display_name_enc").in("id", ids);
      const parsed = people.error ? null : nameRows.safeParse(people.data);
      return parsed?.success ? parsed.data : null;
    }),
  );
  if (lots.some((lot) => lot === null)) return null;
  const names = new Map(
    await Promise.all(
      lots.flatMap((lot) => lot ?? []).map(async (row): Promise<[string, string | null]> => {
        if (!row.display_name_enc) return [row.id, null];
        try {
          return [row.id, await decrypt(row.display_name_enc, { table: "profiles", column: "display_name_enc", rowId: row.id })];
        } catch {
          return [row.id, null];
        }
      }),
    ),
  );
  return rows.map((row) => ({ ...row, name: names.get(row.profileId) ?? null }));
}

export async function decideTeamSwap(client: HouseClient, decision: SwapDecision): Promise<TeamSwapResult> {
  const { error } = await client.rpc("decide_team_swap", {
    p_request: decision.requestId,
    p_action: decision.action,
    p_team: decision.teamId,
  });
  return error ? { ok: false, error: teamSwapErrorOf(error, "closed") } : { ok: true };
}
