// Membros da casa (#540, PR 7b): a lista da tela do coordenador de casa, só leitura. O banco recorta pelo papel da
// tela (casa e território, `house_members_in`); aqui só se decifram os nomes (`profile_names`, a mesma regra da RLS).
import "server-only";
import { z } from "zod";
import type { CoordinationCrypto } from "./coordination";
import { readNames } from "./coordination-views";
import type { HouseClient } from "../types";

export type HouseMember = { id: string; name: string | null; unit: string; since: string };

const rows = z.array(z.object({ profile_id: z.guid(), unit_name: z.string(), accepted_at: z.string() }));

/** Os membros da casa `house` no território `unitId`, para quem coordena essa casa ali; `null` se a leitura falhar. */
export async function readHouseMembers(client: HouseClient, house: string, unitId: string, crypto: CoordinationCrypto): Promise<HouseMember[] | null> {
  const unit = z.guid().safeParse(unitId);
  if (!unit.success) return null;
  const { data, error } = await client.rpc("house_members_in", { p_house: house, p_unit: unit.data });
  const parsed = error ? null : rows.safeParse(data ?? []);
  if (!parsed?.success) return null;
  const names = await readNames(client, parsed.data.map((row) => row.profile_id), crypto);
  return parsed.data.map((row) => ({ id: row.profile_id, name: names.get(row.profile_id) ?? null, unit: row.unit_name, since: row.accepted_at }));
}
