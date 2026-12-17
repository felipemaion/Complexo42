// Equipes da coordenação no servidor (#28, #29). Só composição: o cliente com o JWT de quem está logado (R14) chama as
// funções do banco (`create_team`, `add_team_members`, `remove_team_member`, `set_team_lead`, `archive_team`), que
// decidem quem pode (`app.can_manage_unit`, R15) e gravam o `member_moved`. Só o código curto do erro sobe, nunca a
// mensagem; nada daqui vai para log além de códigos (R11).
import "server-only";
import { z } from "zod";
import { range, readAllPages } from "@/lib/read-pages";
import type { HouseClient } from "@/modules/houses";
import { teamMaxMembers } from "../domain/team-form";
import { canCreateTeamUnder } from "../domain/team-parents";
import { parseTeamMemberRoles, type MemberRole } from "../domain/team-roles";
import { lookupOwn } from "@/lib/lookup-own";
import { effectiveScopeRole, scopeRoleNames } from "@/lib/scope-roles";

export type TeamError = "invalid" | "forbidden" | "not_member" | "wrong_house" | "failed";
type Result<T extends object = object> = ({ ok: true } & T) | { ok: false; error: TeamError };

// PT422: a pessoa não é da casa que cumpre o papel (#526).
const errorByCode: Record<string, TeamError> = { "42501": "forbidden", "22023": "invalid", P0002: "not_member", PT422: "wrong_house" };

function errorOf(error: unknown): TeamError {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return lookupOwn(errorByCode, code) ?? "failed";
}

const invalid = { ok: false, error: "invalid" } as const;
const ids = z.array(z.guid()).min(1).max(200);

export async function createTeam(client: HouseClient, input: unknown): Promise<Result<{ id: string }>> {
  const parsed = z.strictObject({ parentId: z.guid(), name: z.string().min(2).max(80) }).safeParse(input);
  if (!parsed.success) return invalid;
  const { data, error } = await client.rpc("create_team", { p_parent: parsed.data.parentId, p_name: parsed.data.name });
  if (error) return { ok: false, error: errorOf(error) };
  const id = z.guid().safeParse(data);
  return id.success ? { ok: true, id: id.data } : { ok: false, error: "failed" };
}

const addedRows = z.array(z.object({ profile_id: z.string(), added: z.boolean() }));

/** O banco responde uma linha por pessoa, sem o motivo da recusa. Quem não voltou na resposta, ou ficou de fora pelo teto de membros (`p_max`), conta como recusado. */
export async function addTeamMembers(client: HouseClient, input: unknown): Promise<Result<{ added: string[]; refused: string[] }>> {
  const parsed = z.strictObject({ teamId: z.guid(), profileIds: ids }).safeParse(input);
  if (!parsed.success) return invalid;
  const { teamId, profileIds } = parsed.data;
  const { data, error } = await client.rpc("add_team_members", { p_team: teamId, p_profiles: profileIds, p_max: teamMaxMembers });
  if (error) return { ok: false, error: errorOf(error) };
  const rows = addedRows.safeParse(data ?? []);
  if (!rows.success) return { ok: false, error: "failed" };
  const added = new Set(rows.data.filter((row) => row.added).map((row) => row.profile_id));
  return { ok: true, added: profileIds.filter((id) => added.has(id)), refused: profileIds.filter((id) => !added.has(id)) };
}

export async function removeTeamMember(client: HouseClient, input: unknown): Promise<Result<{ removed: boolean }>> {
  const parsed = z.strictObject({ teamId: z.guid(), profileId: z.guid() }).safeParse(input);
  if (!parsed.success) return invalid;
  const { data, error } = await client.rpc("remove_team_member", { p_team: parsed.data.teamId, p_profile: parsed.data.profileId });
  if (error) return { ok: false, error: errorOf(error) };
  return typeof data === "boolean" ? { ok: true, removed: data } : { ok: false, error: "failed" };
}

/** `profileId` nulo tira o líder (ninguém fica como líder). */
export async function setTeamLead(client: HouseClient, input: unknown): Promise<Result> {
  const parsed = z.strictObject({ teamId: z.guid(), profileId: z.guid().nullable() }).safeParse(input);
  if (!parsed.success) return invalid;
  const { error } = await client.rpc("set_team_lead", { p_team: parsed.data.teamId, p_profile: parsed.data.profileId });
  return error ? { ok: false, error: errorOf(error) } : { ok: true };
}

/** Troca (ou tira, com `profileId` nulo) o porta-voz da equipe numa operação (#526). Só o manager acima da equipe. */
export async function setTeamSpokesperson(client: HouseClient, input: unknown): Promise<Result> {
  const parsed = z.strictObject({ teamId: z.guid(), profileId: z.guid().nullable() }).safeParse(input);
  if (!parsed.success) return invalid;
  const { error } = await client.rpc("set_team_spokesperson", { p_team: parsed.data.teamId, p_profile: parsed.data.profileId });
  return error ? { ok: false, error: errorOf(error) } : { ok: true };
}

/** O papel de cada membro pela casa (#526). Falha ou fora do formato: nulo (a tela não mostra papéis nem as escolhas). */
export async function readTeamRoles(client: HouseClient, teamId: string): Promise<Map<string, MemberRole> | null> {
  if (!z.guid().safeParse(teamId).success) return null;
  const { data, error } = await client.rpc("team_member_roles", { p_team: teamId });
  return error ? null : parseTeamMemberRoles(data);
}

const managerPathRows = z.array(z.object({ unit: z.object({ path: z.string() }) }));

/** Os caminhos das unidades onde a pessoa é `manager` (a RLS só mostra os papéis dela a ela). Falha: lista vazia. */
export async function readManagerPaths(client: HouseClient, userId: string): Promise<string[]> {
  const { data, error } = await client
    .from("role_assignments")
    .select("unit:units!inner(path)")
    .eq("profile_id", userId)
    .eq("role", "manager")
    .is("revoked_at", null);
  const rows = error ? null : managerPathRows.safeParse(data);
  return rows?.success ? rows.data.map((row) => row.unit.path) : [];
}

/** Só equipe sem membros: com membros o banco recusa (22023, "invalid"). */
export async function archiveTeam(client: HouseClient, input: unknown): Promise<Result> {
  const parsed = z.strictObject({ teamId: z.guid() }).safeParse(input);
  if (!parsed.success) return invalid;
  const { error } = await client.rpc("archive_team", { p_team: parsed.data.teamId });
  return error ? { ok: false, error: errorOf(error) } : { ok: true };
}

const roleRows = z.array(z.object({ role: z.string(), unit: z.object({ id: z.string(), path: z.string(), type: z.object({ key: z.string() }) }) }));
const typeRows = z.array(z.object({ id: z.string(), is_team: z.boolean() }));
const unitRows = z.array(
  z.object({ id: z.string(), name: z.string(), path: z.string(), parent_id: z.string().nullable(), type_id: z.string(), state_code: z.string().nullable() }),
);

export type ParentUnit = { id: string; name: string };
export type ManagedTeam = { id: string; name: string; path: string; parentName: string | null };

async function readTeamTypeIds(client: HouseClient): Promise<Set<string> | null> {
  const { data, error } = await client.from("unit_types").select("id,is_team");
  const rows = error ? null : typeRows.safeParse(data);
  return rows?.success ? new Set(rows.data.filter((t) => t.is_team).map((t) => t.id)) : null;
}

/**
 * Só conforto (R15): as unidades onde a pessoa pode criar equipe (`canCreateTeamUnder`, ADR 0020 §6; fora as equipes) e as equipes ativas desse escopo. `create_team` e as demais funções conferem no banco. Falha na leitura:
 * nada para mostrar.
 */
export async function readManagedTeams(client: HouseClient, userId: string): Promise<{ parents: ParentUnit[]; teams: ManagedTeam[] }> {
  const none = { parents: [], teams: [] };
  const roles = await client
    .from("role_assignments")
    .select("role,unit:units!inner(id,path,type:unit_types!inner(key))")
    .eq("profile_id", userId)
    .in("role", [...scopeRoleNames])
    .is("revoked_at", null);
  const parsed = roles.error ? null : roleRows.safeParse(roles.data);
  if (!parsed?.success) return none;
  const mine = parsed.data.flatMap((row) => {
    const role = effectiveScopeRole(row.role, row.unit.type.key);
    return role ? [{ role, unit: row.unit }] : [];
  });
  if (mine.length === 0) return none;
  const teamTypes = await readTeamTypeIds(client);
  // Em páginas: acima de `max_rows` o PostgREST cortaria a árvore sem avisar (#677).
  const all = await readAllPages((from, to) => range(client.from("units").select("id,name,path,parent_id,type_id,state_code").eq("status", "active").order("path", { ascending: true }), from, to));
  const units = all.error ? null : unitRows.safeParse(all.data);
  if (!teamTypes || !units?.success) return none;
  const roots = mine.map((row) => row.unit.path);
  const scopes = mine.map((row) => ({ role: row.role, path: row.unit.path }));
  const inScope = units.data.filter((unit) => roots.some((root) => unit.path === root || unit.path.startsWith(`${root}.`)));
  const nameById = new Map(units.data.map((unit) => [unit.id, unit.name]));
  return {
    parents: inScope
      .filter((unit) => !teamTypes.has(unit.type_id))
      .filter((unit) => canCreateTeamUnder({ path: unit.path, parentId: unit.parent_id, stateCode: unit.state_code }, scopes))
      .map(({ id, name }) => ({ id, name })),
    teams: inScope
      .filter((unit) => teamTypes.has(unit.type_id))
      .map((unit) => ({ id: unit.id, name: unit.name, path: unit.path, parentName: (unit.parent_id && nameById.get(unit.parent_id)) || null })),
  };
}

const teamRow = z.object({ id: z.string(), name: z.string(), path: z.string(), type_id: z.string(), status: z.string() });
const memberRows = z.array(z.object({ profile_id: z.string(), member_role: z.string() }));
const nameRows = z.array(z.object({ id: z.string(), display_name_enc: z.string().nullable() }));

type Decrypt = (value: string, context: { table: string; column: string; rowId: string }) => Promise<string>;

export type TeamMember = { profileId: string; /** O nome decifrado, ou nulo se não pôde ser lido. */ name: string | null; isLead: boolean };
export type TeamDetail = { id: string; name: string; path: string; members: TeamMember[] };

/** A equipe ativa com os membros vigentes (líder primeiro, depois por nome). Qualquer falha ou "não é equipe ativa": nulo. */
export async function readTeam(client: HouseClient, teamId: string, decrypt: Decrypt): Promise<TeamDetail | null> {
  if (!z.guid().safeParse(teamId).success) return null;
  const unit = await client.from("units").select("id,name,path,type_id,status").eq("id", teamId).maybeSingle();
  const found = unit.error ? null : teamRow.safeParse(unit.data);
  const teamTypes = await readTeamTypeIds(client);
  if (!found?.success || found.data.status !== "active" || !teamTypes?.has(found.data.type_id)) return null;
  const links = await client.from("unit_members").select("profile_id,member_role").eq("unit_id", teamId).is("left_at", null).limit(500);
  const members = links.error ? null : memberRows.safeParse(links.data);
  if (!members?.success) return null;
  let names = new Map<string, string | null>();
  if (members.data.length > 0) {
    const people = await client.from("profiles").select("id,display_name_enc").in("id", members.data.map((m) => m.profile_id));
    const rows = people.error ? null : nameRows.safeParse(people.data);
    if (!rows?.success) return null;
    names = new Map(
      await Promise.all(
        rows.data.map(async (row): Promise<[string, string | null]> => {
          if (!row.display_name_enc) return [row.id, null];
          try {
            return [row.id, await decrypt(row.display_name_enc, { table: "profiles", column: "display_name_enc", rowId: row.id })];
          } catch {
            return [row.id, null];
          }
        }),
      ),
    );
  }
  const list = members.data
    .map((m): TeamMember => ({ profileId: m.profile_id, name: names.get(m.profile_id) ?? null, isLead: m.member_role === "lead" }))
    .toSorted((a, b) => Number(b.isLead) - Number(a.isLead) || (a.name ?? "￿").localeCompare(b.name ?? "￿", "pt-BR"));
  return { id: found.data.id, name: found.data.name, path: found.data.path, members: list };
}
