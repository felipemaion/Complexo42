"use server";
// Missões e tarefas de equipe (#431). Só composição: sessão (JWT, R14), o formulário conferido e a função do banco, que
// decide quem pode (R15) e grava a trilha. Nada do que a pessoa escreveu vai para log ou URL.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sessionHouseClient } from "@/modules/houses";
import { counterValue, filterQuery, formToReopen, mineCounters, parseCounter, parseMissionFilter, parseShown, parseWorkForm, runCounters, runWorkCall, type WorkError } from "@/modules/team-work";
import { isUuid } from "@/modules/teams";
import { HOME_PATH, missionBoardPath, missionSchedulePath, TASKS_PATH, teamWorkPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

/** Roda o formulário e diz para onde voltar; `error` quando foi recusado. */
async function perform(formData: FormData): Promise<{ url: string; error?: WorkError }> {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(HOME_PATH);
  // Para onde voltar: o quadro, o cronograma ou a tela da equipe do formulário, ou "Minhas tarefas". Nunca texto livre no caminho.
  const team = formData.get("volta");
  const mission = formData.get("quadro");
  let path = TASKS_PATH;
  const missionPath = formData.get("vista") === "cronograma" ? missionSchedulePath : missionBoardPath;
  if (isUuid(team)) path = isUuid(mission) ? missionPath(team.toLowerCase(), mission.toLowerCase()) : teamWorkPath(team.toLowerCase());
  // Os filtros do quadro voltam conferidos (ADR 0024 §5): só valores conhecidos vão para a URL. No formulário têm outro
  // nome, porque `pessoa` já é o responsável em criar e reatribuir.
  const kept = filterQuery(parseMissionFilter({ pessoa: formData.get("filtro_pessoa"), situacao: formData.get("filtro_situacao") }));
  // "Coordeno" volta para a própria aba, e as duas guardam o contador. O filtro por missão é só de "Minhas tarefas" (#719).
  const onlyMission = formData.get("filtro_missao");
  const isRun = path === TASKS_PATH && formData.get("vista") === "coordeno";
  const only = path === TASKS_PATH ? parseCounter(formData.get("filtro_so"), isRun ? runCounters : mineCounters) : undefined;
  // Quantas a pessoa já tinha pedido com "Ver mais" (#847).
  const seen = formData.get("filtro_ver");
  const shown = isRun && typeof seen === "string" ? parseShown(seen) : undefined;
  const place = isRun ? `&aba=coordeno${shown ? `&ver=${shown}` : ""}` : path === TASKS_PATH && isUuid(onlyMission) ? `&missao=${onlyMission.toLowerCase()}` : kept ? `&${kept}` : "";
  // A tarefa aberta no painel continua aberta; a cancelada sai das telas.
  const openTask = formData.get("filtro_tarefa");
  const panel = path === TASKS_PATH && isUuid(openTask) && formData.get("acao") !== "cancel" ? `&tarefa=${openTask.toLowerCase()}` : "";
  const filter = `${place}${only ? `&so=${counterValue(only)}` : ""}${panel}`;
  // A recém-criada quase nunca cabe no contador ligado: volta sem ele, para ela aparecer na lista (revisão do #841).
  const doneFilter = formData.get("acao") === "create_task" ? `${place}${panel}` : filter;
  // Reabre o que o envio pede (#666) e leva a página até ele.
  const reopen = (outcome: { ok: boolean; id?: string }) => {
    // Em "Coordeno", a tarefa criada abre no painel; a recusada volta ao formulário da mesma missão (#719).
    if (isRun && formData.get("acao") === "create_task") {
      const target = outcome.ok ? outcome.id : formData.get("alvo");
      return isUuid(target) ? `&${outcome.ok ? "tarefa" : "nova"}=${target.toLowerCase()}` : "";
    }
    const form = formToReopen(formData.get("acao"), formData.get("alvo"), outcome);
    return form ? `&abrir=${form}#${form === "missao" ? "nova-missao" : `missao-${form}`}` : "";
  };
  const call = parseWorkForm(formData);
  if (!call) {
    // Nos formulários com título a falha de forma é do texto; nos outros não há campo para apontar.
    const error = formData.has("titulo") ? "text" : "invalid";
    return { url: `${path}?erro=${error}${filter}${reopen({ ok: false })}`, error };
  }
  const result = await runWorkCall(client, call);
  if (!result.ok) {
    log.warn("team_work_refused", { reason: result.error });
    return { url: `${path}?erro=${result.error}${filter}${reopen(result)}`, error: result.error };
  }
  revalidatePath(path);
  return { url: `${path}?ok=${formData.get("acao") as string}${doneFilter}${reopen(result)}` };
}

export async function workAction(formData: FormData): Promise<void> {
  redirect((await perform(formData)).url);
}

/** Igual a `workAction`, mas a recusa volta como código, para o formulário aberto guardar o que foi digitado (#671). */
export async function keptWorkAction(formData: FormData): Promise<{ error: WorkError }> {
  const { url, error } = await perform(formData);
  if (error) return { error };
  redirect(url);
}
