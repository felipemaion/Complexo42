// Modelos de missão no servidor (ADR 0025). Cliente com o JWT de quem está logado (R14): a RLS só devolve o que a
// pessoa pode usar (`app.can_read_mission_template`); as funções do banco decidem quem escreve.
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";
import { effectiveScopeRole, scopeRoleNames } from "@/lib/scope-roles";
import { templateSpheres, type TemplateAnchor, type TemplateSphere, type TemplateSummary } from "../domain/templates";

const spheres = z.array(z.object({ sphere: z.enum(templateSpheres) })).transform((rows) => rows.map((r) => r.sphere));
const listRows = z.array(
  z.object({
    id: z.string(), title: z.string(), description: z.string().nullable(), status: z.enum(["active", "archived"]), owner_id: z.string().nullable(),
    anchor: z.object({ name: z.string() }).nullable(), spheres, tasks: z.array(z.object({ count: z.number() })),
  }),
);

/** Os modelos que a pessoa vê, por título. Falha na leitura: nulo. */
export async function readTemplates(client: HouseClient, userId: string): Promise<TemplateSummary[] | null> {
  const { data, error } = await client
    .from("mission_templates")
    .select("id,title,description,status,owner_id,anchor:units(name),spheres:mission_template_spheres(sphere),tasks:mission_template_tasks(count)")
    .order("title", { ascending: true })
    .limit(1000);
  const rows = error ? null : listRows.safeParse(data);
  if (!rows?.success) return null;
  return rows.data.map((r) => ({
    id: r.id, title: r.title, description: r.description, archived: r.status === "archived", mine: r.owner_id === userId,
    anchorName: r.anchor?.name ?? null, spheres: r.spheres, taskCount: r.tasks[0]?.count ?? 0,
  }));
}

export type TemplateTask = {
  id: string; title: string; description: string | null; requiresApproval: boolean;
  startOffset: number | null; dueOffset: number | null; after: string[]; items: { id: string; title: string }[];
};
export type TemplateDetail = {
  id: string; title: string; description: string | null; archived: boolean; mine: boolean; spheres: TemplateSphere[];
  anchor: { id: string; name: string; path: string; key: string }; tasks: TemplateTask[];
};

const detailRow = z.object({
  id: z.string(), title: z.string(), description: z.string().nullable(), status: z.enum(["active", "archived"]), owner_id: z.string().nullable(),
  anchor: z.object({ id: z.string(), name: z.string(), path: z.string(), type: z.object({ key: z.string() }) }), spheres,
});
const taskRows = z.array(
  z.object({
    id: z.string(), title: z.string(), description: z.string().nullable(), requires_approval: z.boolean(),
    start_offset_days: z.number().nullable(), due_offset_days: z.number().nullable(),
    items: z.array(z.object({ id: z.string(), position: z.number(), title: z.string() })),
  }),
);
const dependencyRows = z.array(z.object({ task_id: z.string(), depends_on: z.string() }));

/** Um modelo com as tarefas na ordem, o "depois de" e os subitens. Não visível ou falha: nulo. */
export async function readTemplate(client: HouseClient, userId: string, templateId: string): Promise<TemplateDetail | null> {
  const [template, tasks, dependencies] = await Promise.all([
    client
      .from("mission_templates")
      .select("id,title,description,status,owner_id,anchor:units!inner(id,name,path,type:unit_types!inner(key)),spheres:mission_template_spheres(sphere)")
      .eq("id", templateId)
      .maybeSingle(),
    client
      .from("mission_template_tasks")
      .select("id,title,description,requires_approval,start_offset_days,due_offset_days,items:mission_template_items(id,position,title)")
      .eq("template_id", templateId)
      .order("position", { ascending: true }),
    client.from("mission_template_dependencies").select("task_id,depends_on").eq("template_id", templateId),
  ]);
  if (template.error || tasks.error || dependencies.error || !template.data) return null;
  const head = detailRow.safeParse(template.data);
  const rows = taskRows.safeParse(tasks.data);
  const links = dependencyRows.safeParse(dependencies.data);
  if (!head.success || !rows.success || !links.success) return null;
  const t = head.data;
  return {
    id: t.id, title: t.title, description: t.description, archived: t.status === "archived", mine: t.owner_id === userId, spheres: t.spheres,
    anchor: { id: t.anchor.id, name: t.anchor.name, path: t.anchor.path, key: t.anchor.type.key },
    tasks: rows.data.map((r) => ({
      id: r.id, title: r.title, description: r.description, requiresApproval: r.requires_approval,
      startOffset: r.start_offset_days, dueOffset: r.due_offset_days,
      after: links.data.filter((l) => l.task_id === r.id).map((l) => l.depends_on),
      items: [...r.items].sort((a, b) => a.position - b.position).map((i) => ({ id: i.id, title: i.title })),
    })),
  };
}

const unit = z.object({ id: z.string(), name: z.string(), path: z.string(), status: z.string(), type: z.object({ key: z.string(), is_team: z.boolean() }) });
const roleRows = z.array(z.object({ role: z.string(), unit }));
const leadRows = z.array(z.object({ unit }));

/**
 * De onde a pessoa cria modelos: as unidades dos papéis de coordenação (os efetivos, como `has_scope_over`) e as equipes
 * que ela lidera (T5). Falha na leitura: lista vazia, e a tela não oferece criar.
 */
export async function readTemplateAnchors(client: HouseClient, userId: string): Promise<TemplateAnchor[]> {
  const [roles, leads] = await Promise.all([
    client.from("role_assignments").select("role,unit:units!inner(id,name,path,status,type:unit_types!inner(key,is_team))").eq("profile_id", userId).in("role", [...scopeRoleNames]).is("revoked_at", null),
    client.from("unit_members").select("unit:units!inner(id,name,path,status,type:unit_types!inner(key,is_team))").eq("profile_id", userId).eq("member_role", "lead").is("left_at", null),
  ]);
  const coordination = roles.error ? null : roleRows.safeParse(roles.data);
  const led = leads.error ? null : leadRows.safeParse(leads.data);
  const anchors = new Map<string, TemplateAnchor>();
  for (const row of coordination?.success ? coordination.data : []) {
    const role = effectiveScopeRole(row.role, row.unit.type.key);
    if ((role !== "manager" && role !== "monitor") || row.unit.status !== "active") continue;
    const before = anchors.get(row.unit.id);
    anchors.set(row.unit.id, { id: row.unit.id, name: row.unit.name, key: row.unit.type.key, path: row.unit.path, coordinates: true, manager: role === "manager" || Boolean(before?.manager) });
  }
  for (const row of led?.success ? led.data : []) {
    if (!row.unit.type.is_team || row.unit.status !== "active" || anchors.has(row.unit.id)) continue;
    anchors.set(row.unit.id, { id: row.unit.id, name: row.unit.name, key: row.unit.type.key, path: row.unit.path, coordinates: false, manager: false });
  }
  return [...anchors.values()].sort((a, b) => a.path.localeCompare(b.path));
}
