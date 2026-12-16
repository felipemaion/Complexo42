// Busca de pessoas por nome e por e-mail no servidor (#420, ADR 0003). Cliente com o JWT de quem está logado (R14): o
// banco decide escopo, limite por hora e auditoria. NOME: o banco entrega (id, nome cifrado) do escopo; aqui se decifra,
// filtra e ordena em memória, e só a página vira cartão. O termo não vai ao banco. E-MAIL: vai à função de busca exata.
// Nada daqui escreve em log: o termo e os nomes são dados pessoais (R11).
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";
import { maxCarriedIds } from "../domain/search-form";
import { maxSearchSkills } from "../domain/search-params";
import { nameTermLimits, normalizedNameHas, normalizePersonName, parsePeopleQuery } from "../domain/people-query";
import { defaultSearchPageSize, errorOf, maxSearchPageSize, toPeople, type Decrypt, type PersonResult, type SearchError } from "./search";

/** `rest`: os ids das páginas seguintes, em ordem (até `maxCarriedIds`), para o "ver mais" não buscar tudo de novo. */
export type LookupResult = { ok: true; people: PersonResult[]; total: number; nextPage: number | null; rest: string[] } | { ok: false; error: SearchError };
export type MoreResult = { ok: true; people: PersonResult[]; rest: string[] } | { ok: false; error: SearchError };

export { maxCarriedIds };

const input = z.strictObject({
  term: z.string().min(nameTermLimits.min).max(nameTermLimits.max),
  skillIds: z.array(z.guid()).max(maxSearchSkills),
  mode: z.enum(["all", "any"]),
  state: z.string().regex(/^[A-Z]{2}$/).optional(),
  municipality: z.number().int().positive().optional(),
  unit: z.guid().optional(),
  noTeam: z.boolean().optional(),
  cohortIds: z.array(z.guid()).optional(),
  scope: z.guid().optional(),
  house: z.string().optional(),
  limit: z.number().int().min(1).max(maxSearchPageSize).optional(),
  page: z.number().int().min(1).optional(),
});

const candidates = z.array(z.tuple([z.string(), z.string().nullable()]));
const card = z.object({
  profile_id: z.string(),
  display_name_enc: z.string().nullable(),
  state_code: z.string().nullable(),
  municipality_code: z.number().nullable(),
  team_name: z.string().nullable(),
  skill_ids: z.array(z.string()),
});
const cards = z.array(card);

/** Quantos nomes se decifram de cada vez: não abre dezenas de milhares de promessas juntas. */
const decryptBatch = 1000;

const invalid = { ok: false, error: "invalid" } as const;

async function matching(list: z.infer<typeof candidates>, term: string, decrypt: Decrypt): Promise<{ id: string; key: string }[]> {
  const words = normalizePersonName(term).split(" ");
  const found: { id: string; key: string }[] = [];
  for (let from = 0; from < list.length; from += decryptBatch) {
    await Promise.all(
      list.slice(from, from + decryptBatch).map(async ([id, encrypted]) => {
        if (!encrypted) return;
        try {
          const key = normalizePersonName(await decrypt(encrypted, { table: "profiles", column: "display_name_enc", rowId: id }));
          if (normalizedNameHas(key, words)) found.push({ id, key });
        } catch {
          // Nome ilegível não casa com termo nenhum.
        }
      }),
    );
  }
  // Os dois lados já estão sem acento e em minúsculas: a comparação simples basta e é estável pelo id.
  return found.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.id < b.id ? -1 : 1));
}

export async function searchPeopleByName(client: HouseClient, raw: unknown, decrypt: Decrypt): Promise<LookupResult> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return invalid;
  const filters = parsed.data;
  const limit = filters.limit ?? defaultSearchPageSize;
  const page = filters.page ?? 1;
  const { data, error } = await client.rpc("search_people_name_candidates", {
    p_skill_ids: filters.skillIds.length > 0 ? filters.skillIds : null,
    p_mode: filters.mode,
    p_state: filters.state ?? null,
    p_municipality: filters.municipality ?? null,
    p_unit: filters.unit ?? null,
    p_no_team: filters.noTeam ?? false,
    p_cohort: filters.cohortIds ?? null,
    ...(filters.scope && { p_scope: filters.scope }),
    ...(filters.house && { p_house: filters.house }),
  });
  if (error) return { ok: false, error: errorOf(error) };
  const list = candidates.safeParse(data ?? []);
  if (!list.success) return { ok: false, error: "failed" };
  const found = await matching(list.data, filters.term, decrypt);
  const ids = found.slice((page - 1) * limit, page * limit).map((f) => f.id);
  const nextPage = found.length > page * limit ? page + 1 : null;
  const rest = found.slice(page * limit, page * limit + maxCarriedIds).map((f) => f.id);
  if (ids.length === 0) return { ok: true, people: [], total: found.length, nextPage, rest };
  const people = await readCards(client, ids, filters.skillIds, decrypt);
  return people.ok ? { ok: true, people: people.people, total: found.length, nextPage, rest } : people;
}

/** Os cartões destes ids, nesta ordem; o banco confere de novo o papel e o escopo, e quem saiu dele não volta. */
async function readCards(client: HouseClient, ids: string[], chosen: readonly string[], decrypt: Decrypt): Promise<{ ok: true; people: PersonResult[] } | { ok: false; error: SearchError }> {
  const { data, error } = await client.rpc("people_cards", { p_ids: ids });
  if (error) return { ok: false, error: errorOf(error) };
  const rows = cards.safeParse(data ?? []);
  if (!rows.success) return { ok: false, error: "failed" };
  const byId = new Map(rows.data.map((r) => [r.profile_id, r]));
  const ordered = ids.flatMap((id) => byId.get(id) ?? []);
  return { ok: true, people: await toPeople(client, ordered.map((r) => withCommon(r, chosen)), decrypt) };
}

const moreInput = z.strictObject({ ids: z.array(z.guid()).min(1).max(maxCarriedIds), skillIds: z.array(z.guid()).max(maxSearchSkills), limit: z.number().int().min(1).max(maxSearchPageSize).optional() });

/** A página seguinte de uma busca por nome já feita: sem nova busca (não conta no limite) e decifrando só a página. */
export async function morePeopleByName(client: HouseClient, raw: unknown, decrypt: Decrypt): Promise<MoreResult> {
  const parsed = moreInput.safeParse(raw);
  if (!parsed.success) return invalid;
  const { ids, skillIds, limit = defaultSearchPageSize } = parsed.data;
  const people = await readCards(client, ids.slice(0, limit), skillIds, decrypt);
  return people.ok ? { ok: true, people: people.people, rest: ids.slice(limit) } : people;
}

const withCommon = (r: z.infer<typeof card>, chosen: readonly string[]) => ({ ...r, common_count: r.skill_ids.filter((id) => chosen.includes(id)).length });

/** O e-mail inteiro; fora do escopo e inexistente voltam igualmente vazios (o banco decide). */
export async function findPersonByEmail(client: HouseClient, email: string, decrypt: Decrypt): Promise<LookupResult> {
  const query = parsePeopleQuery(email);
  if (query.kind !== "email") return invalid;
  const { data, error } = await client.rpc("find_person_by_email", { p_email: query.email });
  if (error) return { ok: false, error: errorOf(error) };
  const rows = cards.safeParse(data ?? []);
  if (!rows.success) return { ok: false, error: "failed" };
  const people = await toPeople(client, rows.data.map((r) => withCommon(r, [])), decrypt);
  return { ok: true, people, total: people.length, nextPage: null, rest: [] };
}
