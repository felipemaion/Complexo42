"use server";
// Equipes da coordenação (#28, #29). Só composição: sessão (JWT, R14), o formulário conferido e as funções do banco,
// que decidem quem pode mexer na equipe (R15) e gravam o `member_moved` (sem nome). A tela só escolhe a mensagem.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sessionHouseClient, type HouseClient } from "@/modules/houses";
import { addTeamMembers, archiveTeam, createTeam, isUuid, parseProfileIds, parseTeamName, removeTeamMember, setTeamLead, setTeamSpokesperson, type TeamError } from "@/modules/teams";
import { HOME_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

const TEAMS_PATH = "/coordenacao/equipes";

async function requireClient(): Promise<HouseClient> {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(HOME_PATH);
  return client;
}

/** O id da equipe do formulário; sem id válido volta para a lista (nunca monta caminho com texto livre). */
function teamIdOf(formData: FormData): string {
  const id = formData.get("equipe");
  if (!isUuid(id)) redirect(`${TEAMS_PATH}?erro=invalid`);
  return id.toLowerCase();
}

function failed(path: string, event: string, error: TeamError): never {
  log.warn(event, { reason: error });
  redirect(`${path}?erro=${error}`);
}

function done(teamPath: string, query: string): never {
  revalidatePath(TEAMS_PATH);
  revalidatePath(teamPath);
  redirect(`${teamPath}?${query}`);
}

export async function createTeamAction(formData: FormData): Promise<void> {
  const client = await requireClient();
  const parent = formData.get("pai");
  const name = parseTeamName(formData.get("nome"));
  if (!isUuid(parent) || !name.ok) redirect(`${TEAMS_PATH}?erro=invalid`);
  const result = await createTeam(client, { parentId: parent.toLowerCase(), name: name.name });
  if (!result.ok) failed(TEAMS_PATH, "team_create_refused", result.error);
  done(`${TEAMS_PATH}/${result.id}`, "ok=criada");
}

/** Das telas de busca e da equipe: as pessoas marcadas (`pessoa`, repetido) entram na equipe (`equipe`). */
export async function addMembersAction(formData: FormData): Promise<void> {
  const client = await requireClient();
  const teamId = teamIdOf(formData);
  const teamPath = `${TEAMS_PATH}/${teamId}`;
  const people = parseProfileIds(formData.getAll("pessoa"));
  if (!people.ok) redirect(`${teamPath}?erro=invalid`);
  const result = await addTeamMembers(client, { teamId, profileIds: people.ids });
  if (!result.ok) failed(teamPath, "team_add_refused", result.error);
  done(teamPath, `ok=adicionadas&n=${result.added.length}&r=${result.refused.length}`);
}

export async function removeMemberAction(formData: FormData): Promise<void> {
  const client = await requireClient();
  const teamId = teamIdOf(formData);
  const teamPath = `${TEAMS_PATH}/${teamId}`;
  const profileId = formData.get("pessoa");
  if (!isUuid(profileId)) redirect(`${teamPath}?erro=invalid`);
  const result = await removeTeamMember(client, { teamId, profileId: profileId.toLowerCase() });
  if (!result.ok) failed(teamPath, "team_remove_refused", result.error);
  done(teamPath, result.removed ? "ok=removida" : "ok=nao-estava");
}

/** Sem `pessoa` (campo vazio), tira o líder: a equipe fica sem líder. */
export async function setLeadAction(formData: FormData): Promise<void> {
  const client = await requireClient();
  const teamId = teamIdOf(formData);
  const teamPath = `${TEAMS_PATH}/${teamId}`;
  const profileId = formData.get("pessoa");
  if (profileId !== "" && !isUuid(profileId)) redirect(`${teamPath}?erro=invalid`);
  const result = await setTeamLead(client, { teamId, profileId: profileId === "" ? null : profileId.toLowerCase() });
  if (!result.ok) failed(teamPath, "team_lead_refused", result.error);
  done(teamPath, profileId === "" ? "ok=sem-lider" : "ok=lider");
}

/** Porta-voz da equipe (#526): troca numa operação. Sem `pessoa` (campo vazio), a equipe fica sem porta-voz. */
export async function setSpokespersonAction(formData: FormData): Promise<void> {
  const client = await requireClient();
  const teamId = teamIdOf(formData);
  const teamPath = `${TEAMS_PATH}/${teamId}`;
  const profileId = formData.get("pessoa");
  if (profileId !== "" && !isUuid(profileId)) redirect(`${teamPath}?erro=invalid`);
  const result = await setTeamSpokesperson(client, { teamId, profileId: profileId === "" ? null : profileId.toLowerCase() });
  if (!result.ok) failed(teamPath, "team_spokesperson_refused", result.error);
  done(teamPath, profileId === "" ? "ok=sem-porta-voz" : "ok=porta-voz");
}

export async function archiveTeamAction(formData: FormData): Promise<void> {
  const client = await requireClient();
  const teamId = teamIdOf(formData);
  const result = await archiveTeam(client, { teamId });
  if (!result.ok) failed(`${TEAMS_PATH}/${teamId}`, "team_archive_refused", result.error);
  done(TEAMS_PATH, "ok=arquivada");
}
