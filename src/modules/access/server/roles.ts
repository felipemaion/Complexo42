// Tela de papéis da coordenação no servidor (#22, ADR 0002). Tudo com o cliente do JWT de quem
// está logado (R14): a concessão é `grant_role_by_email` (o banco decide com `app.can_grant_role`,
// limita as tentativas e responde de forma neutra); a revogação é o UPDATE de `revoked_at`, que a
// RLS só deixa passar com `app.can_revoke_role`; a lista é o que a RLS devolve. O e-mail não vai
// para log nem para erro (R11).
import "server-only";
import { z } from "zod";
import { chunks, readAllPages } from "@/lib/read-pages";
import { decryptField } from "@/server/crypto";
import {
  grantableRoles,
  grantableUnits,
  rolesInScope,
  unitTrail,
  type GrantableRole,
  type RoleGrantRequest,
  type ScopeUnit,
} from "../domain/role-grants";
import { houseLeaderOutcomeSchema, houseLeaderUnits, type HouseLeaderOutcome, type HouseLeaderRequest } from "../domain/house-leaders";
import type { AccessClient, CoordinationClient } from "../types";
import { AccessError } from "../types";
import { callRpc, normalizedEmailSchema } from "./access";
import { withDbDigest } from "@/server/db-error";

type Decrypt = typeof decryptField;

/** Concede o papel pelo e-mail. Sem retorno: a resposta do banco é neutra. Recusa e limite viram `AccessError`. */
export async function grantRoleByEmail(client: AccessClient, request: RoleGrantRequest): Promise<void> {
  await callRpc(client, "grant_role_by_email", {
    p_email: normalizedEmailSchema.parse(request.email),
    p_role: z.enum(grantableRoles).parse(request.role),
    p_unit: z.uuid().parse(request.unitId),
  });
}

export type RoleRevokeResult = { ok: true } | { ok: false; error: "forbidden" | "failed" };

/**
 * Revoga uma atribuição ativa. A RLS (`role_assignments_revoke`) filtra as linhas que quem está
 * logado não pode revogar: nenhuma linha atualizada é recusa, não sucesso (falha fechada).
 * `revoked_by` e o `role_revoked` do audit_log saem dos gatilhos do banco.
 */
export async function revokeRoleAssignment(client: CoordinationClient, assignmentId: string): Promise<RoleRevokeResult> {
  const { data, error } = await client
    .from("role_assignments")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", z.uuid().parse(assignmentId))
    .is("revoked_at", null)
    .select("id");
  if (error) return { ok: false, error: "failed" };
  return Array.isArray(data) && data.length === 1 ? { ok: true } : { ok: false, error: "forbidden" };
}

export type RoleGrantsUnit = { id: string; label: string };
export type RoleGrantsRow = { id: string; name: string | null; role: GrantableRole; unitLabel: string; grantedAt: string };
export type RoleGrantsScreen = { units: RoleGrantsUnit[]; roles: RoleGrantsRow[] };

const managerRows = z.array(z.object({ unit: z.object({ path: z.string() }) }));
const unitRows = z.array(z.object({ id: z.string(), name: z.string(), path: z.string(), status: z.string() }));
const assignmentRows = z.array(
  z.object({
    id: z.string(),
    profile_id: z.string(),
    role: z.enum(grantableRoles),
    granted_by: z.string().nullable(),
    granted_at: z.string(),
    unit_id: z.string(),
    unit: z.object({ path: z.string() }),
  }),
);
const nameRows = z.array(z.object({ id: z.string(), display_name_enc: z.string().nullable() }));

/** Lê e confere o formato; erro do banco ou formato inesperado é falha visível (nunca lista vazia silenciosa). */
async function rows<T>(query: PromiseLike<{ data: unknown; error: unknown }>, schema: z.ZodType<T>, what: string): Promise<T> {
  const { data, error } = await query;
  if (error) throw withDbDigest(new Error(`role_grants_read_failed:${what}`), error);
  const parsed = schema.safeParse(data ?? []);
  if (!parsed.success) throw new Error(`role_grants_read_failed:${what}:shape`);
  return parsed.data;
}

/** Os ids vão no endereço da consulta e a resposta é cortada em 1000: em lotes (#685). */
async function inLots<T>(ids: readonly string[], read: (lot: string[]) => Promise<T[]>): Promise<T[]> {
  return (await Promise.all(chunks(ids).map(read))).flat();
}

const personRows = z.array(z.object({ id: z.string(), display_name_enc: z.string().nullable(), state_code: z.string().nullable() }));

async function decryptName(row: { id: string; display_name_enc: string | null }, decrypt: Decrypt): Promise<string | null> {
  if (row.display_name_enc === null) return null;
  try {
    return await decrypt(row.display_name_enc, { table: "profiles", column: "display_name_enc", rowId: row.id });
  } catch {
    // Nome ilegível não derruba a tela: a linha aparece com o texto de "sem nome".
    return null;
  }
}

/** Nomes decifrados no servidor (R13). Perfil que a RLS não mostra, sem nome ou que não decifra: nulo. */
export async function readNames(client: CoordinationClient, ids: readonly string[], decrypt: Decrypt): Promise<Map<string, string | null>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const found = await inLots(unique, (ids) => rows(client.from("profiles").select("id,display_name_enc").in("id", ids), nameRows, "profiles"));
  return new Map(await Promise.all(found.map(async (row): Promise<[string, string | null]> => [row.id, await decryptName(row, decrypt)])));
}

export type PersonSummary = { name: string | null; homeState: string | null };

/**
 * O nome e a UF de casa, da mesma linha do perfil e sob a mesma RLS (a coordenação estadual, #541, mostra "mora em
 * outro estado"). Perfil que a RLS não mostra não volta; a UF é nula em perfil incompleto.
 */
export async function readPeople(client: CoordinationClient, ids: readonly string[], decrypt: Decrypt): Promise<Map<string, PersonSummary>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const found = await inLots(unique, (ids) => rows(client.from("profiles").select("id,display_name_enc,state_code").in("id", ids), personRows, "profiles"));
  const people = await Promise.all(
    found.map(async (row): Promise<[string, PersonSummary]> => [row.id, { name: await decryptName(row, decrypt), homeState: row.state_code }]),
  );
  return new Map(people);
}

/**
 * O que a tela mostra: as unidades onde quem está logado pode conceder e os papéis que ele pode
 * revogar, com nome e unidade. Os filtros são conforto (R15); a RLS já limita o que volta.
 */
export async function readRoleGrantsScreen(client: CoordinationClient, userId: string, decrypt: Decrypt = decryptField): Promise<RoleGrantsScreen> {
  const me = z.guid().parse(userId);
  const [mine, units, assignments] = await Promise.all([
    rows(
      client.from("role_assignments").select("unit:units!inner(path)").eq("profile_id", me).eq("role", "manager").is("revoked_at", null),
      managerRows,
      "own_roles",
    ),
    rows(
      readAllPages((from, to) => client.from("units").select("id,name,path,status").order("path", { ascending: true }).order("id", { ascending: true }).range(from, to)),
      unitRows,
      "units",
    ),
    rows(
      readAllPages((from, to) =>
        client
          .from("role_assignments")
          .select("id,profile_id,role,granted_by,granted_at,unit_id,unit:units!inner(path)")
          .is("revoked_at", null)
          .is("house_key", null)
          .in("role", [...grantableRoles])
          .order("granted_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      ),
      assignmentRows,
      "assignments",
    ),
  ]);
  const managerPaths = mine.map((row) => row.unit.path);
  const known: ScopeUnit[] = units.map(({ id, name, path }) => ({ id, name, path }));
  // Só as ativas recebem papel novo; as arquivadas ainda servem para nomear um papel antigo.
  const active = known.filter((unit) => units.some((row) => row.id === unit.id && row.status === "active"));
  const listed = rolesInScope(
    assignments.map((row) => ({
      id: row.id,
      profileId: row.profile_id,
      role: row.role,
      grantedBy: row.granted_by,
      unitId: row.unit_id,
      unitPath: row.unit.path,
      grantedAt: row.granted_at,
    })),
    { userId: me, managerPaths },
  );
  const names = await readNames(client, listed.map((row) => row.profileId), decrypt);
  return {
    units: grantableUnits(active, managerPaths).map((unit) => ({ id: unit.id, label: unitTrail(known, unit.path) })),
    roles: listed.map((row) => ({
      id: row.id,
      name: names.get(row.profileId) ?? null,
      role: row.role,
      unitLabel: unitTrail(known, row.unitPath),
      grantedAt: row.grantedAt,
    })),
  };
}

/** Nomeia o líder de uma casa (#526, #540) e devolve o que o banco respondeu. Resposta desconhecida e recusa viram `AccessError`. */
export async function grantHouseLeaderByEmail(client: AccessClient, request: HouseLeaderRequest): Promise<HouseLeaderOutcome> {
  const data = await callRpc(client, "grant_house_leader_by_email", {
    p_email: normalizedEmailSchema.parse(request.email),
    p_unit: z.uuid().parse(request.unitId),
    p_house: z.string().min(1).parse(request.house),
  });
  const outcome = houseLeaderOutcomeSchema.safeParse(data);
  if (!outcome.success) throw new AccessError("db_error");
  return outcome.data;
}

export type HouseLeaderRow = { id: string; name: string | null; house: string; unitLabel: string; grantedAt: string };
/**
 * `regional`: só a(s) própria(s) região(ões) do coordenador regional (a tela fala da região); falso para o
 * estadual e o nacional (a tela fala de "território").
 */
/**
 * `group`: o estado a que a unidade pertence (o próprio, se for um estado), para o seletor agrupar por estado (#540);
 * nulo na raiz. `short`: o rótulo dentro do grupo (a região sem o estado); nulo no próprio estado ("todo o estado").
 */
export type HouseLeaderUnit = { id: string; label: string; group: string | null; short: string | null };
export type HouseLeadersScreen = { units: HouseLeaderUnit[]; regional: boolean; leaders: HouseLeaderRow[] };

const leaderUnitRows = z.array(
  z.object({ id: z.string(), name: z.string(), path: z.string(), status: z.string(), type: z.object({ key: z.string() }) }),
);
const leaderRows = z.array(
  z.object({ id: z.string(), profile_id: z.string(), house_key: z.string(), granted_at: z.string(), unit_id: z.string() }),
);

/**
 * As unidades ativas onde quem está logado nomeia líder de casa (`houseLeaderUnits`) e os líderes já nomeados nelas
 * (#526, #540). Quem não nomeia em lugar nenhum recebe listas vazias e a tela nem mostra a seção (conforto, R15: o banco
 * decide). Os líderes vêm sem filtro de unidade na consulta (a lista do nacional estouraria a URL) e são filtrados aqui;
 * a RLS já limita o que volta.
 */
export async function readHouseLeadersScreen(client: CoordinationClient, userId: string, decrypt: Decrypt = decryptField): Promise<HouseLeadersScreen> {
  const me = z.guid().parse(userId);
  const mine = await rows(
    client.from("role_assignments").select("unit:units!inner(path)").eq("profile_id", me).eq("role", "manager").is("revoked_at", null),
    managerRows,
    "own_roles",
  );
  const managerPaths = mine.map((row) => row.unit.path);
  if (managerPaths.length === 0) return { units: [], regional: false, leaders: [] };
  const all = await rows(
    readAllPages((from, to) =>
      client.from("units").select("id,name,path,status,type:unit_types!inner(key)").order("path", { ascending: true }).order("id", { ascending: true }).range(from, to),
    ),
    leaderUnitRows,
    "units",
  );
  const known: ScopeUnit[] = all.map(({ id, name, path }) => ({ id, name, path }));
  const offered = houseLeaderUnits(
    all.filter((unit) => unit.status === "active").map((unit) => ({ id: unit.id, name: unit.name, path: unit.path, type: unit.type.key })),
    managerPaths,
  );
  if (offered.length === 0) return { units: [], regional: false, leaders: [] };
  const labels = new Map(offered.map((unit) => [unit.id, unitTrail(known, unit.path)]));
  const found = await rows(
    readAllPages((from, to) =>
      client
        .from("role_assignments")
        .select("id,profile_id,house_key,granted_at,unit_id")
        .eq("role", "house_coordinator")
        .is("revoked_at", null)
        .order("granted_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    ),
    leaderRows,
    "house_leaders",
  );
  const inScope = found.filter((row) => labels.has(row.unit_id));
  const names = await readNames(client, inScope.map((row) => row.profile_id), decrypt);
  // Pelo rótulo (a raiz primeiro): "Minas Gerais" fica junto das regiões dela, e "São Paulo" antes de "Sergipe".
  const states = all.filter((unit) => unit.type.key === "state");
  const stateOf = (path: string) => states.find((state) => path === state.path || path.startsWith(`${state.path}.`));
  const options = offered
    .map((unit) => {
      const label = labels.get(unit.id) ?? unit.name;
      const state = stateOf(unit.path);
      const short = !state || state.id === unit.id ? null : unitTrail(known, unit.path).split(" › ").slice(1).join(" › ") || unit.name;
      return { id: unit.id, label, group: state?.name ?? null, short, root: unit.type === "national" };
    })
    .toSorted((a, b) => Number(b.root) - Number(a.root) || a.label.localeCompare(b.label, "pt-BR"));
  return {
    units: options.map(({ id, label, group, short }) => ({ id, label, group, short })),
    regional: offered.every((unit) => unit.type === "region" && managerPaths.includes(unit.path)),
    leaders: inScope.map((row) => ({
      id: row.id,
      name: names.get(row.profile_id) ?? null,
      house: row.house_key,
      unitLabel: labels.get(row.unit_id) ?? "",
      grantedAt: row.granted_at,
    })),
  };
}
