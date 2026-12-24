// Atividades da Nacional, do estado e da casa (#527, ADR 0021). Regras puras de tela: só conforto (R15), quem decide
// é cada função do banco.
import { z } from "zod";

export type ActivityOrigin = "national" | "state" | "region" | "house";
export type ResponseStatus = "doing" | "delivered" | "approved" | "refused";
export type Activity = {
  id: string;
  title: string;
  description: string | null;
  dueOn: string;
  status: "open" | "closed" | "cancelled";
  origin: ActivityOrigin;
  individual: boolean;
  response: ResponseStatus | null;
  /** Curso da casa (#740, ADR 0026); `required` falso é o curso aberto de outra casa, optativo. */
  course: boolean;
  required: boolean;
  /** As redes cujos links a atividade pede (#742, ADR 0027); vazio sem pedido. */
  linkNetworks: readonly string[];
  points: number;
  /** A medalha escolhida na publicação (#704). */
  badgeName: string | null;
};
export type ActivityStep = "start" | "deliver" | "refuse";

/** A mesma lista fechada da recusa de tarefa (ADR 0019 §4). */
export const activityRefusalReasons = ["no_time", "not_my_skill", "conflict", "other"] as const;

export const activityTitleMaxLength = 120;
export const activityDescriptionMaxLength = 500;

/** `absent`: faltou no curso presencial (#741); não há o que começar nem marcar (o banco recusa). */
export function activitySteps(activity: Activity, absent = false): ActivityStep[] {
  if (absent || activity.status !== "open" || (activity.response !== null && activity.response !== "doing")) return [];
  const next: ActivityStep = activity.response === null ? "start" : "deliver";
  return activity.individual ? [next, "refuse"] : [next];
}

/** O destaque da Nacional vale até a pessoa entregar. */
export function isNationalPending(activity: Activity): boolean {
  return activity.origin === "national" && activity.status === "open" && (activity.response === null || activity.response === "doing");
}

/**
 * O lugar da atividade na agenda de "Minhas tarefas". A entregue espera a aprovação mesmo depois de encerrada: o banco
 * ainda aceita aprovar ou devolver. A optativa (curso aberto de outra casa) não atrasa.
 */
export function activityDueState(activity: Activity): "pinned" | "open" | "optional" | "delivered" | "finished" {
  if (isNationalPending(activity)) return "pinned";
  if (activity.response === "delivered" && activity.status !== "cancelled") return "delivered";
  if (activity.status !== "open" || activity.response === "approved" || activity.response === "refused") return "finished";
  return activity.required ? "open" : "optional";
}

export type ListEntry<T> = { kind: "task"; item: T } | { kind: "activity"; item: Activity };

/** Uma lista só (tarefas de equipe e atividades): a Nacional pendente no topo, depois por prazo, aprovadas no fim. */
export function singleList<T extends { dueOn: string; status: string }>(tasks: readonly T[], activities: readonly Activity[]): ListEntry<T>[] {
  const entries: ListEntry<T>[] = [
    ...tasks.map((item): ListEntry<T> => ({ kind: "task", item })),
    ...activities.map((item): ListEntry<T> => ({ kind: "activity", item })),
  ];
  const rank = (entry: ListEntry<T>): number => {
    if (entry.kind === "activity") return isNationalPending(entry.item) ? 0 : entry.item.response === "approved" ? 2 : 1;
    return entry.item.status === "approved" ? 2 : 1;
  };
  return entries.toSorted((a, b) => rank(a) - rank(b) || a.item.dueOn.localeCompare(b.item.dueOn));
}

export type ActivityAction =
  | "publish" | "start" | "deliver" | "refuse" | "approve" | "return" | "due" | "points" | "close" | "cancel"
  | "course_create" | "course_update";
/** `networks`: as redes pedidas na publicação (#742), gravadas logo depois de criar a atividade. */
export type ActivityCall = { action: ActivityAction; rpc: string; args: Record<string, string | number | null>; networks?: string[] };
/** As listas fechadas da config para os links das redes: as chaves das redes e os motivos da devolução. */
export type LinkLists = { networks: readonly string[]; reasons: readonly string[] };

/** Um valor da lista de pontos (#32). Sem o campo: `undefined`, e o banco usa o padrão. Fora da lista: nulo. */
export function parsePointsField(raw: FormDataEntryValue | null, options: readonly number[]): number | undefined | null {
  if (raw === null || raw === "") return undefined;
  return options.find((option) => String(option) === raw) ?? null;
}

const uuid = z.uuid();
const date = z.iso.date();
const title = z.string().trim().min(3).max(activityTitleMaxLength);
/** O alvo do formulário: `unidade|casa`, com a casa vazia na Nacional e no estado. */
const target = z.string().regex(/^[0-9a-f-]{36}\|[a-z0-9-]{0,63}$/i);

const BY_ACTIVITY = {
  start: "start_activity",
  deliver: "deliver_activity",
  close: "close_activity",
  cancel: "cancel_activity",
} as const;

export function parseActivityForm(formData: FormData, links: LinkLists = { networks: [], reasons: [] }, pointOptions: readonly number[] = []): ActivityCall | null {
  const field = (name: string): string => {
    const value = formData.get(name);
    return typeof value === "string" ? value : "";
  };
  const action = field("acao");

  if (action === "publish") {
    const to = target.safeParse(field("alvo"));
    const name = title.safeParse(field("titulo"));
    const due = date.safeParse(field("prazo"));
    const description = field("descricao").trim();
    const person = field("pessoa");
    const badge = field("medalha");
    if (badge !== "" && !uuid.safeParse(badge).success) return null;
    const points = parsePointsField(formData.get("pontos"), pointOptions);
    if (points === null) return null;
    if (!to.success || !name.success || !due.success || description.length > activityDescriptionMaxLength) return null;
    if (person !== "" && !uuid.safeParse(person).success) return null;
    const [unit = "", house = ""] = to.data.split("|");
    if (!uuid.safeParse(unit).success) return null;
    // Os links das redes (#742) só se pedem na atividade de casa, com redes da config e sem repetir.
    const networks = formData.getAll("rede").map(String);
    if (networks.length > 0 && (house === "" || new Set(networks).size !== networks.length || networks.some((n) => !links.networks.includes(n)))) return null;
    return {
      action,
      rpc: "create_activity",
      args: { p_unit: unit, p_house: house || null, p_assignee: person || null, p_title: name.data, p_description: description, p_due: due.data, ...(badge && { p_badge: badge }), ...(points !== undefined && { p_points: points }) },
      ...(networks.length > 0 && { networks }),
    };
  }

  const id = uuid.safeParse(field("atividade"));
  if (!id.success) return null;
  const p_activity = id.data;
  if (action === "start" || action === "deliver" || action === "close" || action === "cancel") {
    return { action, rpc: BY_ACTIVITY[action], args: { p_activity } };
  }
  if (action === "refuse") {
    const reason = z.enum(activityRefusalReasons).safeParse(field("motivo"));
    return reason.success ? { action, rpc: "refuse_activity", args: { p_activity, p_reason: reason.data } } : null;
  }
  if (action === "approve" || action === "return") {
    const person = uuid.safeParse(field("pessoa"));
    if (!person.success) return null;
    if (action === "approve") return { action, rpc: "approve_activity_response", args: { p_activity, p_person: person.data } };
    // Devolver com motivo (#742): só da lista fechada; sem motivo, a devolução de sempre.
    const reason = field("motivo");
    if (reason !== "" && !links.reasons.includes(reason)) return null;
    return { action, rpc: "return_activity_response", args: { p_activity, p_person: person.data, ...(reason && { p_reason: reason }) } };
  }
  if (action === "points") {
    const points = parsePointsField(formData.get("pontos"), pointOptions);
    return points === null || points === undefined ? null : { action, rpc: "set_activity_points", args: { p_activity, p_points: points } };
  }
  if (action === "due") {
    const due = date.safeParse(field("prazo"));
    return due.success ? { action, rpc: "set_activity_due", args: { p_activity, p_due: due.data } } : null;
  }
  return null;
}
