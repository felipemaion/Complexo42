"use server";
// Atividades (#527). Só composição: sessão (JWT, R14), o formulário conferido e a função do banco, que decide quem pode
// (R15) e grava a trilha. Nada do que a pessoa escreveu vai para log ou URL.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { instance } from "@config/instance";
import { parseActivityForm, parseActivityLinks, readMyActivityLinks, runActivityCall, saveActivityLinks } from "@/modules/activities";
import { sessionHouseClient } from "@/modules/houses";
import { isUuid } from "@/modules/teams";
import { ACTIVITIES_PATH, activityPath, HOME_PATH, TASKS_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

const linkLists = { networks: instance.linkChecks.networks.map((n) => n.key), reasons: instance.linkChecks.returnReasons };

export async function activityAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(HOME_PATH);
  // Para onde voltar: "Minhas tarefas", a lista de quem publica ou o detalhe. Nunca texto livre no caminho.
  const back = formData.get("volta");
  let path = TASKS_PATH;
  if (back === "lista") path = ACTIVITIES_PATH;
  else if (isUuid(back)) path = activityPath(back.toLowerCase());
  const call = parseActivityForm(formData, linkLists, instance.points.options);
  // Em "Minhas tarefas" há dois tipos de resultado: a volta diz que este é de uma atividade.
  const from = path === TASKS_PATH ? "&de=atividade" : "";
  if (!call) redirect(`${path}?erro=invalid${from}`);
  const result = await runActivityCall(client, call);
  if (!result.ok) {
    log.warn("activity_refused", { reason: result.error });
    redirect(`${path}?erro=${result.error}${from}`);
  }
  revalidatePath(path);
  redirect(`${path}?ok=${call.action}${from}`);
}

/**
 * Enviar os links das redes e marcar como feito (#742, ADR 0027 §3): grava os links (cifrados no servidor) e entrega. Os
 * links não vão para log nem para a URL; o erro diz só que algum link não confere.
 */
export async function activityLinksAction(formData: FormData): Promise<void> {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(HOME_PATH);
  const back = (query: string): never => redirect(`${TASKS_PATH}?${query}&de=atividade`);
  const id = formData.get("atividade");
  if (!isUuid(id)) back("erro=invalid");
  const activityId = String(id).toLowerCase();
  const asked = await readMyActivityLinks(client, activityId, user.id);
  if (!asked) back("erro=failed");
  const requested = asked?.networks ?? [];
  const fields = Object.fromEntries(requested.map((key) => [`link_${key}`, String(formData.get(`link_${key}`) ?? "")]));
  const parsed = parseActivityLinks(fields, requested, instance.linkChecks.networks);
  // "Salvar sem enviar" guarda o que já tem; enviar exige todas as redes pedidas (o banco confere de novo).
  const send = formData.get("enviar") !== "nao";
  if (!parsed.ok || (send && Object.keys(parsed.links).length !== requested.length)) back("erro=links");
  const links = parsed.ok ? parsed.links : {};
  const saved = await saveActivityLinks(client, { activityId, userId: user.id, links });
  if (!saved.ok) {
    log.warn("activity_links_refused", { reason: saved.error });
    back(`erro=${saved.error}`);
  }
  if (!send) {
    revalidatePath(TASKS_PATH);
    back("ok=links_saved");
  }
  const delivered = await runActivityCall(client, { action: "deliver", rpc: "deliver_activity", args: { p_activity: activityId } });
  if (!delivered.ok) {
    log.warn("activity_refused", { reason: delivered.error });
    back(`erro=${delivered.error}`);
  }
  revalidatePath(TASKS_PATH);
  back("ok=deliver");
}
