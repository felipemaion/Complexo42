// Quem não tem nenhum líder da casa acima, líder ou não (#823, #828, ADR 0029 §2): a Nacional muda a série e confere a trilha.
// O banco decide quem entra na lista e devolve vazio para quem não é da Nacional (R15); aqui só se junta o nome.
import "server-only";
import { z } from "zod";
import type { HouseClient } from "../types";
import type { CoordinationCrypto } from "./coordination";
import { readNames } from "./coordination-views";
import type { SeriesPending } from "./series-trail";

const rows = z.array(
  z.object({
    profile_id: z.guid(), house_key: z.string(), unit_name: z.string(), leads: z.boolean(), level: z.string(), in_trail: z.boolean(),
    delivered: z.number(), overdue: z.boolean(), has_video: z.boolean(), erase_at: z.string().nullable(),
  }),
);

/** `leads`: lidera a casa em `unit`; senão, é membro ali. `pending`: o que a trilha dela pede de quem confere; nulo fora da primeira série. */
export type NationalSeriesPerson = { id: string; name: string | null; house: string; unit: string; leads: boolean; level: string; pending: SeriesPending | null };

/** A lista, com quem espera conferência primeiro; `null` se a leitura falhar. */
export async function readNationalSeries(client: HouseClient, crypto: CoordinationCrypto): Promise<NationalSeriesPerson[] | null> {
  const { data, error } = await client.rpc("series_without_house_leader", {});
  const parsed = error ? null : rows.safeParse(data ?? []);
  if (!parsed?.success) return null;
  const names = await readNames(client, parsed.data.map((row) => row.profile_id), crypto);
  return parsed.data.map((row) => ({
    id: row.profile_id,
    name: names.get(row.profile_id) ?? null,
    house: row.house_key,
    unit: row.unit_name,
    leads: row.leads,
    level: row.level,
    pending: row.in_trail ? { delivered: row.delivered, overdue: row.overdue, hasVideo: row.has_video, eraseAt: row.erase_at } : null,
  }));
}

/** Se ninguém pode conferir a trilha de quem está logado; na falha da leitura, não avisa. */
export async function readOwnSeriesUnreviewable(client: HouseClient): Promise<boolean> {
  const { data, error } = await client.rpc("my_series_without_reviewer", {});
  return !error && data === true;
}
