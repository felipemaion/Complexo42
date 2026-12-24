// Missões da equipe no servidor (#431). Cliente com o JWT de quem está logado (R14): a RLS decide o que volta e cada
// função do banco decide quem escreve. Só o código curto do erro sobe (R11).
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";
import type { TaskView } from "../domain/my-tasks";
import type { WorkCall } from "../domain/work-forms";
import { dayBr } from "../domain/my-tasks";
import { refusalFor, type WorkError } from "../domain/refusal";

export async function runWorkCall(client: HouseClient, call: WorkCall): Promise<{ ok: true; id?: string } | { ok: false; error: WorkError }> {
  const { data, error } = await client.rpc(call.rpc, call.args);
  if (!error) return typeof data === "string" ? { ok: true, id: data } : { ok: true };
  const { code, message } = error as { code?: unknown; message?: unknown };
  return { ok: false, error: refusalFor(code, message) };
}

const teamRows = z.array(z.object({ member_role: z.string(), unit: z.object({ id: z.string(), name: z.string(), status: z.string(), type: z.object({ is_team: z.boolean() }) }) }));

/** As equipes ativas de que a pessoa é membro. Falha na leitura: nulo. */
export async function readMyTeams(client: HouseClient, userId: string): Promise<{ id: string; name: string; isLead: boolean }[] | null> {
  const { data, error } = await client.from("unit_members").select("member_role,unit:units!inner(id,name,status,type:unit_types!inner(is_team))").eq("profile_id", userId).is("left_at", null);
  const rows = error ? null : teamRows.safeParse(data);
  if (!rows?.success) return null;
  return rows.data.filter((r) => r.unit.status === "active" && r.unit.type.is_team).map((r) => ({ id: r.unit.id, name: r.unit.name, isLead: r.member_role === "lead" }));
}

const teamRow = z.object({ id: z.string(), name: z.string(), status: z.string(), type: z.object({ is_team: z.boolean() }) });
const rosterRows = z.array(z.object({ profile_id: z.string(), display_name_enc: z.string().nullable(), is_lead: z.boolean(), is_member: z.boolean() }));
const missionRows = z.array(
  z.object({ id: z.string(), title: z.string(), description: z.string().nullable(), owner_id: z.string().nullable(), due_on: z.string(), status: z.enum(["open", "completed", "cancelled"]) }),
);
const taskRows = z.array(
  z.object({
    id: z.string(), mission_id: z.string(), title: z.string(), description: z.string().nullable(), status: z.enum(["todo", "doing", "delivered", "approved", "cancelled"]),
    assignee_id: z.string().nullable(), assigned_by: z.string().nullable(), created_by: z.string().nullable(), due_on: z.string(),
    starts_on: z.string().nullable(), requires_approval: z.boolean(), created_at: z.string(), points: z.number(),
  }),
);
const dependencyRows = z.array(z.object({ task_id: z.string(), depends_on: z.string() }));
const itemRows = z.array(z.object({ id: z.string(), task_id: z.string(), title: z.string(), done_at: z.string().nullable() }));

const proposalRows = z.array(z.object({ id: z.string(), mission_id: z.string(), title: z.string(), description: z.string().nullable(), created_by: z.string().nullable() }));

type Decrypt = (value: string, context: { table: string; column: string; rowId: string }) => Promise<string>;
export type Person = { id: string; name: string | null; isLead: boolean; isMember: boolean };
export type TeamTask = TaskView & {
  missionId: string; title: string; description: string | null; createdBy: string | null;
  /** ADR 0024: "Começa em" (opcional), a marca "Requer aprovação da entrega", o dia da criação e as anteriores. */
  startsOn: string | null; requiresApproval: boolean; createdOn: string; dependsOn: string[];
  /** Quanto o responsável ganha na aprovação; 0 quando não vale pontos. */
  points: number;
  /** ADR 0025: os subitens, na ordem em que foram acrescentados. */
  items: TaskItem[];
};
/** Proposta (#704): a RLS só a devolve a quem conduz a equipe e ao autor. */
export type Proposal = { id: string; title: string; description: string | null; createdBy: string | null };
export type Mission = { id: string; title: string; description: string | null; ownerId: string | null; dueOn: string; status: "open" | "completed" | "cancelled"; tasks: TeamTask[]; proposals: Proposal[] };
export type TaskItem = { id: string; title: string; done: boolean };
export type TeamWork = { id: string; name: string; canRun: boolean; people: Person[]; missions: Mission[] };

/** O nome que não abre fica nulo: a tela diz "sem nome", sem derrubar a lista. */
function namesOf(roster: z.infer<typeof rosterRows>, decrypt: Decrypt): Promise<Person[]> {
  return Promise.all(
    roster.map(async (p): Promise<Person> => {
      let name: string | null = null;
      if (p.display_name_enc) {
        try {
          name = await decrypt(p.display_name_enc, { table: "profiles", column: "display_name_enc", rowId: p.profile_id });
        } catch {
          name = null;
        }
      }
      return { id: p.profile_id, name, isLead: p.is_lead, isMember: p.is_member };
    }),
  );
}

/** Os nomes de quem está nestas equipes, pela mesma função da tela da equipe. A equipe que falhar fica sem nomes. */
export async function readTeamNames(client: HouseClient, teamIds: readonly string[], decrypt: Decrypt): Promise<Map<string, string | null>> {
  const people = await Promise.all(
    [...new Set(teamIds)].map(async (teamId) => {
      const { data, error } = await client.rpc("team_roster", { p_team: teamId });
      const roster = error ? null : rosterRows.safeParse(data ?? []);
      return roster?.success ? namesOf(roster.data, decrypt) : [];
    }),
  );
  return new Map(people.flat().map((person) => [person.id, person.name]));
}

/**
 * A equipe com missões, tarefas e nomes. Nulo (404) para quem não é membro nem coordena: `coordinates` vem do escopo de
 * coordenação de quem chama. Só conforto (R15): sem direito, o banco não devolve nada e recusa toda escrita.
 */
export async function readTeamWork(client: HouseClient, teamId: string, userId: string, coordinates: boolean, decrypt: Decrypt): Promise<TeamWork | null> {
  if (!z.guid().safeParse(teamId).success) return null;
  const [unit, roster, missions, tasks, proposals, links, checklist] = await Promise.all([
    client.from("units").select("id,name,status,type:unit_types!inner(is_team)").eq("id", teamId).maybeSingle(),
    client.rpc("team_roster", { p_team: teamId }),
    client.from("team_missions").select("id,title,description,owner_id,due_on,status").eq("unit_id", teamId).order("due_on", { ascending: true }).limit(200),
    client.from("team_tasks").select("id,mission_id,title,description,status,assignee_id,assigned_by,created_by,due_on,starts_on,requires_approval,created_at,points").eq("unit_id", teamId).neq("status", "cancelled").neq("status", "proposed").order("due_on", { ascending: true }).limit(1000),
    client.from("team_tasks").select("id,mission_id,title,description,created_by").eq("unit_id", teamId).eq("status", "proposed").order("created_at", { ascending: true }).limit(200),
    // Até 10 anteriores por tarefa (ADR 0024): 1000 tarefas cabem em 10000 ligações.
    client.from("team_task_dependencies").select("task_id,depends_on").eq("unit_id", teamId).limit(10000),
    // Até 20 subitens por tarefa (ADR 0025): 1000 tarefas cabem em 20000.
    client.from("team_task_items").select("id,task_id,title,done_at").eq("unit_id", teamId).order("position", { ascending: true }).limit(20000),
  ]);
  const team = unit.error ? null : teamRow.safeParse(unit.data);
  const who = roster.error ? null : rosterRows.safeParse(roster.data ?? []);
  const found = missions.error ? null : missionRows.safeParse(missions.data);
  const items = tasks.error ? null : taskRows.safeParse(tasks.data);
  const asked = proposals.error ? null : proposalRows.safeParse(proposals.data);
  if (!asked?.success) return null;
  const edges = links.error ? null : dependencyRows.safeParse(links.data);
  const checks = checklist.error ? null : itemRows.safeParse(checklist.data);
  if (!team?.success || team.data.status !== "active" || !team.data.type.is_team || !who?.success || !found?.success || !items?.success || !edges?.success || !checks?.success) return null;
  const me = who.data.find((p) => p.profile_id === userId && p.is_member);
  if (!me && !coordinates) return null;
  const people = await namesOf(who.data, decrypt);
  const list = items.data.map((t): TeamTask => ({
    id: t.id, missionId: t.mission_id, title: t.title, description: t.description, status: t.status,
    assigneeId: t.assignee_id, assignedBy: t.assigned_by, createdBy: t.created_by, dueOn: t.due_on,
    startsOn: t.starts_on, requiresApproval: t.requires_approval, createdOn: dayBr(t.created_at), points: t.points,
    dependsOn: edges.data.filter((e) => e.task_id === t.id).map((e) => e.depends_on),
    items: checks.data.filter((i) => i.task_id === t.id).map((i) => ({ id: i.id, title: i.title, done: i.done_at !== null })),
  }));
  return {
    id: team.data.id,
    name: team.data.name,
    canRun: coordinates || (me?.is_lead ?? false),
    people: people.toSorted((a, b) => (a.name ?? "￿").localeCompare(b.name ?? "￿", "pt-BR")),
    missions: found.data
      .map((m): Mission => ({ id: m.id, title: m.title, description: m.description, ownerId: m.owner_id, dueOn: m.due_on, status: m.status, tasks: list.filter((t) => t.missionId === m.id),
        proposals: asked.data.filter((p) => p.mission_id === m.id).map((p) => ({ id: p.id, title: p.title, description: p.description, createdBy: p.created_by })) }))
      .toSorted((a, b) => Number(a.status !== "open") - Number(b.status !== "open") || a.dueOn.localeCompare(b.dueOn)),
  };
}

export type TaskDetail = Readonly<{ team: TeamWork; mission: Mission; task: TeamTask }>;

/** Uma tarefa com a missão e a equipe dela, para o painel (#719). Nulo quando não existe mais ou a pessoa não a vê. */
export async function readTaskDetail(client: HouseClient, taskId: string, userId: string, coordinates: (teamId: string) => boolean, decrypt: Decrypt): Promise<TaskDetail | null> {
  if (!z.guid().safeParse(taskId).success) return null;
  const { data, error } = await client.from("team_tasks").select("unit_id").eq("id", taskId).maybeSingle();
  const found = error ? null : z.object({ unit_id: z.string() }).safeParse(data);
  if (!found?.success) return null;
  const team = await readTeamWork(client, found.data.unit_id, userId, coordinates(found.data.unit_id), decrypt);
  const mission = team?.missions.find((m) => m.tasks.some((t) => t.id === taskId));
  const task = mission?.tasks.find((t) => t.id === taskId);
  return team && mission && task ? { team, mission, task } : null;
}
