// Líderes de casa sem líder da mesma casa acima (#823, ADR 0029 §2): quem muda a série deles e confere a trilha é a Nacional.
// O banco decide quem entra na lista e devolve vazio para quem não é da Nacional (R15); aqui só se junta o nome.
import "server-only";
import { z } from "zod";
import type { HouseClient } from "../types";
import type { CoordinationCrypto } from "./coordination";
import { readNames } from "./coordination-views";
import type { SeriesPending } from "./series-trail";

const rows = z.array(
  z.object({
    profile_id: z.guid(), house_key: z.string(), unit_name: z.string(), level: z.string(), in_trail: z.boolean(),
    delivered: z.number(), overdue: z.boolean(), has_video: z.boolean(), erase_at: z.string().nullable(),
  }),
);

/** `pending`: o que a trilha dela pede de quem confere; nulo fora da primeira série. */
export type SeriesLeader = { id: string; name: string | null; house: string; unit: string; level: string; pending: SeriesPending | null };

/** A lista, com quem espera conferência primeiro; `null` se a leitura falhar. */
export async function readSeriesLeaders(client: HouseClient, crypto: CoordinationCrypto): Promise<SeriesLeader[] | null> {
  const { data, error } = await client.rpc("series_leaders_without_above", {});
  const parsed = error ? null : rows.safeParse(data ?? []);
  if (!parsed?.success) return null;
  const names = await readNames(client, parsed.data.map((row) => row.profile_id), crypto);
  return parsed.data.map((row) => ({
    id: row.profile_id,
    name: names.get(row.profile_id) ?? null,
    house: row.house_key,
    unit: row.unit_name,
    level: row.level,
    pending: row.in_trail ? { delivered: row.delivered, overdue: row.overdue, hasVideo: row.has_video, eraseAt: row.erase_at } : null,
  }));
}
