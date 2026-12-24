// Os formulários das missões (#431) viram a chamada de uma função do banco. Só a forma é conferida aqui; quem pode e em
// que estado é de cada função (R15).
import { z } from "zod";
import { refusalReasons } from "./my-tasks";

const id = z.guid();
const title = z.string().trim().min(3).max(120);
const description = (max: number) => z.string().trim().max(max).default("").transform((v) => v || null);
const due = z.iso.date();
const mission = { titulo: title, descricao: description(1000), prazo: due };
const onTask = <A extends string>(acao: A) => z.object({ acao: z.literal(acao), alvo: id });

const forms = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("create_mission"), equipe: id, pessoa: id, ...mission }),
  z.object({ acao: z.literal("update_mission"), alvo: id, pessoa: z.union([id, z.literal("").transform(() => null)]).default(""), ...mission }),
  onTask("complete_mission"),
  onTask("cancel_mission"),
  // "Requer aprovação da entrega" (P1, ADR 0024): caixa de marcar; desmarcada, o navegador não manda o campo.
  z.object({ acao: z.literal("create_task"), alvo: id, pessoa: id, titulo: title, descricao: description(500), prazo: due, aprovacao: z.literal("on").optional(),
    // Sem o campo (tarefa para si), o banco usa 0. A lista de valores é dele.
    pontos: z.string().regex(/^\d{1,4}$/).transform(Number).optional() }),
  z.object({ acao: z.literal("propose"), alvo: id, titulo: title, descricao: description(500) }),
  z.object({ acao: z.literal("accept_proposal"), alvo: id, pessoa: id, prazo: due }),
  onTask("reject_proposal"),
  z.object({ acao: z.literal("reassign"), alvo: id, pessoa: id }),
  z.object({ acao: z.literal("due"), alvo: id, prazo: due }),
  z.object({ acao: z.literal("refuse"), alvo: id, motivo: z.enum(refusalReasons) }),
  z.object({ acao: z.literal("link"), alvo: id, anterior: id }),
  z.object({ acao: z.literal("unlink"), alvo: id, anterior: id }),
  z.object({ acao: z.literal("approval"), alvo: id, valor: z.enum(["1", "0"]) }),
  // Subitens (ADR 0025 §1): título de 1 a 120; marcar e desmarcar pelo mesmo formulário.
  z.object({ acao: z.literal("item_add"), alvo: id, subitem: z.string().trim().min(1).max(120) }),
  z.object({ acao: z.literal("item_remove"), alvo: id }),
  z.object({ acao: z.literal("item_done"), alvo: id, valor: z.enum(["1", "0"]) }),
  // "Começa em" (P3, ADR 0024 §2): vazio limpa, e a tela volta a calcular o início.
  z.object({ acao: z.literal("inicio"), alvo: id, inicio: z.union([due, z.literal("").transform(() => null)]) }),
  onTask("start"),
  onTask("deliver"),
  onTask("approve"),
  onTask("return"),
  onTask("cancel"),
]);

/** `p_tasks` da cópia do modelo (fatia 12) vai como lista de objetos, que o PostgREST entrega como jsonb. */
export type WorkCall = { rpc: string; args: Record<string, string | number | boolean | null | string[] | Record<string, string | null>[]> };
export type WorkAction = z.infer<typeof forms>["acao"];

export function parseWorkForm(data: FormData): WorkCall | null {
  const parsed = forms.safeParse(Object.fromEntries([...data.entries()].filter(([, value]) => typeof value === "string")));
  if (!parsed.success) return null;
  const f = parsed.data;
  switch (f.acao) {
    case "create_mission":
      return { rpc: "create_team_mission", args: { p_team: f.equipe, p_title: f.titulo, p_description: f.descricao, p_owner: f.pessoa, p_due: f.prazo } };
    case "update_mission":
      return { rpc: "update_team_mission", args: { p_mission: f.alvo, p_title: f.titulo, p_description: f.descricao, p_owner: f.pessoa, p_due: f.prazo } };
    case "complete_mission":
      return { rpc: "complete_team_mission", args: { p_mission: f.alvo } };
    case "cancel_mission":
      return { rpc: "cancel_team_mission", args: { p_mission: f.alvo } };
    case "create_task":
      return {
        rpc: "create_team_task",
        args: { p_mission: f.alvo, p_title: f.titulo, p_description: f.descricao, p_assignee: f.pessoa, p_due: f.prazo, p_requires_approval: f.aprovacao === "on", ...(f.pontos !== undefined && { p_points: f.pontos }) },
      };
    case "link":
      return { rpc: "add_team_task_dependency", args: { p_task: f.alvo, p_depends_on: f.anterior } };
    case "unlink":
      return { rpc: "remove_team_task_dependency", args: { p_task: f.alvo, p_depends_on: f.anterior } };
    case "inicio":
      return { rpc: "set_team_task_start", args: { p_task: f.alvo, p_start: f.inicio } };
    case "item_add":
      return { rpc: "add_team_task_item", args: { p_task: f.alvo, p_title: f.subitem } };
    case "item_remove":
      return { rpc: "remove_team_task_item", args: { p_item: f.alvo } };
    case "item_done":
      return { rpc: "set_team_task_item_done", args: { p_item: f.alvo, p_done: f.valor === "1" } };
    case "approval":
      return { rpc: "set_team_task_requires_approval", args: { p_task: f.alvo, p_requires: f.valor === "1" } };
    case "propose":
      return { rpc: "propose_team_task", args: { p_mission: f.alvo, p_title: f.titulo, p_description: f.descricao } };
    case "accept_proposal":
      return { rpc: "accept_team_task_proposal", args: { p_task: f.alvo, p_assignee: f.pessoa, p_due: f.prazo } };
    case "reject_proposal":
      return { rpc: "reject_team_task_proposal", args: { p_task: f.alvo } };
    case "reassign":
      return { rpc: "reassign_team_task", args: { p_task: f.alvo, p_assignee: f.pessoa } };
    case "due":
      return { rpc: "set_team_task_due", args: { p_task: f.alvo, p_due: f.prazo } };
    case "refuse":
      return { rpc: "refuse_team_task", args: { p_task: f.alvo, p_reason: f.motivo } };
    default:
      return { rpc: `${f.acao}_team_task`, args: { p_task: f.alvo } };
  }
}

/**
 * Que formulário a tela da equipe reabre depois do envio (#666): o id de uma missão (o de "Nova tarefa" dela), "missao"
 * (o de "Nova missão") ou nenhum. Só devolve id conferido, porque vai para a URL.
 */
export function formToReopen(action: unknown, target: unknown, outcome: { ok: boolean; id?: string }): string | null {
  const only = (value: unknown) => (id.safeParse(value).success ? (value as string).toLowerCase() : null);
  if (action === "create_mission") return outcome.ok ? only(outcome.id) : "missao";
  if (action === "create_task" && !outcome.ok) return only(target);
  return null;
}
