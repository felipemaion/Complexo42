// Modelos de missão (ADR 0025): as esferas que a âncora oferece, os formulários do editor e a lista. Só a forma é
// conferida aqui; quem pode é das funções do banco (R15). As regras de tela espelham as do banco só para não oferecer o
// que ele recusaria.
import { z } from "zod";
import type { WorkCall } from "./work-forms";

export const templateSpheres = ["national", "state", "regional", "monitor", "house", "team_lead", "team"] as const;
export type TemplateSphere = (typeof templateSpheres)[number];

/** Até onde a âncora oferece, como `app.check_template_spheres`: da âncora para baixo. O líder só oferece `team` (T5). */
export function offeredSpheres(anchorKey: string, coordinates: boolean): TemplateSphere[] {
  if (!coordinates) return ["team"];
  const from = ({ national: 0, state: 1, region: 2 } as Record<string, number | undefined>)[anchorKey];
  return from === undefined ? ["team_lead", "team"] : templateSpheres.slice(from);
}

const id = z.guid();
const title = z.string().trim().min(3).max(120);
const description = (max: number) => z.string().trim().max(max).default("").transform((v) => v || null);
// "Dia +N": vazio é nulo; só inteiro de 0 a 365, escrito em algarismos.
const day = z.union([z.literal("").transform(() => null), z.string().regex(/^\d{1,3}$/).transform(Number).pipe(z.number().max(365))]).default(null);
const task = {
  titulo: title,
  descricao: description(500),
  aprovacao: z.literal("on").optional(),
  inicio_dia: day,
  prazo_dia: day,
};
const startUpToDue = (f: { inicio_dia: number | null; prazo_dia: number | null }) => f.inicio_dia === null || f.prazo_dia === null || f.inicio_dia <= f.prazo_dia;

const forms = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("tpl_create"), ancora: id, titulo: title, descricao: description(1000) }),
  z.object({ acao: z.literal("tpl_update"), alvo: id, titulo: title, descricao: description(1000), esfera: z.array(z.enum(templateSpheres)) }),
  z.object({ acao: z.literal("tpl_archive"), alvo: id }),
  z.object({ acao: z.literal("tpl_task_add"), alvo: id, ...task }).refine(startUpToDue),
  z.object({ acao: z.literal("tpl_task_update"), alvo: id, ...task }).refine(startUpToDue),
  z.object({ acao: z.literal("tpl_task_remove"), alvo: id }),
  z.object({ acao: z.literal("tpl_link"), alvo: id, anterior: id }),
  z.object({ acao: z.literal("tpl_unlink"), alvo: id, anterior: id }),
  z.object({ acao: z.literal("tpl_item_add"), alvo: id, subitem: z.string().trim().min(1).max(120) }),
  z.object({ acao: z.literal("tpl_item_remove"), alvo: id }),
]);

export type TemplateAction = z.infer<typeof forms>["acao"];

export function parseTemplateForm(data: FormData): WorkCall | null {
  const fields = Object.fromEntries([...data.entries()].filter(([key, value]) => key !== "esfera" && typeof value === "string"));
  const parsed = forms.safeParse({ ...fields, esfera: data.getAll("esfera").filter((value) => typeof value === "string") });
  if (!parsed.success) return null;
  const f = parsed.data;
  switch (f.acao) {
    case "tpl_create":
      return { rpc: "create_mission_template", args: { p_anchor: f.ancora, p_title: f.titulo, p_description: f.descricao, p_spheres: [] } };
    case "tpl_update":
      return { rpc: "update_mission_template", args: { p_template: f.alvo, p_title: f.titulo, p_description: f.descricao, p_spheres: f.esfera } };
    case "tpl_archive":
      return { rpc: "archive_mission_template", args: { p_template: f.alvo } };
    case "tpl_task_add":
    case "tpl_task_update": {
      const fields = { p_title: f.titulo, p_description: f.descricao, p_requires_approval: f.aprovacao === "on", p_start_offset: f.inicio_dia, p_due_offset: f.prazo_dia };
      return f.acao === "tpl_task_add"
        ? { rpc: "add_mission_template_task", args: { p_template: f.alvo, ...fields } }
        : { rpc: "update_mission_template_task", args: { p_task: f.alvo, ...fields } };
    }
    case "tpl_task_remove":
      return { rpc: "remove_mission_template_task", args: { p_task: f.alvo } };
    case "tpl_link":
      return { rpc: "add_mission_template_dependency", args: { p_task: f.alvo, p_depends_on: f.anterior } };
    case "tpl_unlink":
      return { rpc: "remove_mission_template_dependency", args: { p_task: f.alvo, p_depends_on: f.anterior } };
    case "tpl_item_add":
      return { rpc: "add_mission_template_item", args: { p_task: f.alvo, p_title: f.subitem } };
    case "tpl_item_remove":
      return { rpc: "remove_mission_template_item", args: { p_item: f.alvo } };
  }
}

/** Para o cartão: as duas primeiras esferas, na ordem de cima para baixo, e quantas faltam. */
export function summarizeSpheres(spheres: readonly TemplateSphere[]): { shown: TemplateSphere[]; more: number } {
  const ordered = templateSpheres.filter((s) => spheres.includes(s));
  return { shown: ordered.slice(0, 2), more: Math.max(ordered.length - 2, 0) };
}

export type TemplateSummary = {
  id: string; title: string; description: string | null; archived: boolean; mine: boolean;
  anchorName: string | null; spheres: TemplateSphere[]; taskCount: number;
};

const fold = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** "Meus modelos" (os arquivados por último) e "Disponíveis para mim" (só os ativos de outros), filtrados pela busca. */
export function splitTemplates(list: readonly TemplateSummary[], search: string): { mine: TemplateSummary[]; available: TemplateSummary[] } {
  const wanted = fold(search.trim());
  const shown = list.filter((t) => !wanted || fold(t.title).includes(wanted));
  return {
    mine: shown.filter((t) => t.mine).sort((a, b) => Number(a.archived) - Number(b.archived)),
    available: shown.filter((t) => !t.mine && !t.archived),
  };
}

/** Uma unidade de onde a pessoa cria modelos: a do papel de coordenação ou a equipe que ela lidera. */
export type TemplateAnchor = { id: string; name: string; key: string; path: string; coordinates: boolean; manager: boolean };

const within = (path: string, root: string) => path === root || path.startsWith(`${root}.`);

/**
 * Se a pessoa ainda tem poder na âncora, como `app.can_create_template_at`: papel de coordenação nela ou acima, ou
 * liderar a equipe que é a âncora. `coordinates` diz quais esferas oferecer.
 */
export function holdsAnchor(anchor: { id: string; path: string }, anchors: readonly TemplateAnchor[]): { holds: boolean; coordinates: boolean } {
  const coordinates = anchors.some((a) => a.coordinates && within(anchor.path, a.path));
  return { holds: coordinates || anchors.some((a) => !a.coordinates && a.id === anchor.id), coordinates };
}

/** Arquiva o dono com poder, ou um gestor na âncora ou acima, se o modelo é compartilhado (T8, T10). */
export function canArchiveTemplate(t: { mine: boolean; spheres: readonly string[]; anchor: { id: string; path: string } }, anchors: readonly TemplateAnchor[]): boolean {
  if (t.mine && holdsAnchor(t.anchor, anchors).holds) return true;
  return t.spheres.length > 0 && anchors.some((a) => a.manager && within(t.anchor.path, a.path));
}
