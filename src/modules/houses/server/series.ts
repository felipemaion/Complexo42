// Séries da casa (#605, ADR 0029): as três funções do banco, com o JWT de quem está logado (R14). O recorte e a permissão
// são do banco.
import "server-only";
import { z } from "zod";
import { lookupOwn } from "@/lib/lookup-own";
import { parseSeriesMove } from "../domain/series";
import type { HouseClient } from "../types";

const mine = z.array(z.object({ level: z.string() }));
const members = z.array(z.object({ profile_id: z.guid(), level: z.string(), can_change: z.boolean() }));

/** A própria série; nulo fora de casa com séries (ou se a leitura falhar: a tela só não mostra a linha). */
export async function readMySeries(client: HouseClient): Promise<string | null> {
  const { data, error } = await client.rpc("my_series", {});
  const parsed = error ? null : mine.safeParse(data ?? []);
  return parsed?.success ? (parsed.data[0]?.level ?? null) : null;
}

export type MemberSeries = { level: string; canChange: boolean };

/** Série por pessoa na lista da casa, e se quem lê pode mudá-la; vazio em casa sem séries ou se a leitura falhar. */
export async function readHouseSeries(client: HouseClient, house: string, unitId: string): Promise<Map<string, MemberSeries>> {
  const unit = z.guid().safeParse(unitId);
  if (!unit.success) return new Map();
  const { data, error } = await client.rpc("house_series_in", { p_house: house, p_unit: unit.data });
  const parsed = error ? null : members.safeParse(data ?? []);
  return new Map(parsed?.success ? parsed.data.map((row) => [row.profile_id, { level: row.level, canChange: row.can_change }]) : []);
}

export type SetSeriesError = "invalid" | "forbidden" | "cycle" | "failed";
export type SetSeriesResult = { ok: true } | { ok: false; error: SetSeriesError };

const errors: Readonly<Record<string, SetSeriesError>> = { "42501": "forbidden", C8101: "cycle", "22023": "invalid" };

/** Muda a série (`set_series`, que confere e audita). `move` é o `série|motivo` do formulário. */
export async function setSeries(client: HouseClient, profileId: unknown, move: unknown): Promise<SetSeriesResult> {
  const id = z.guid().safeParse(profileId);
  const parsed = parseSeriesMove(move);
  if (!id.success || !parsed) return { ok: false, error: "invalid" };
  const { error } = await client.rpc("set_series", { p_person: id.data, p_level: parsed.level, p_reason: parsed.reason });
  if (!error) return { ok: true };
  const code = typeof error === "object" && error !== null ? String((error as { code?: unknown }).code) : "";
  return { ok: false, error: lookupOwn(errors, code) ?? "failed" };
}
