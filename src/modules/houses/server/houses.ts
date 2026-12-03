// Escolha e aceite da casa no servidor (#76, ADR 0008 §2 e §2.1). Recebe o id da casa e a forma
// de entrada, a versão do termo, ou as respostas do questionário, que o servidor pontua (ADR 0014).
// As respostas só são guardadas no pedido de análise (resultado inconclusivo ou totem pendente).
// Toda entrada passa por Zod antes de ir ao banco, que confere de novo (R15).
import "server-only";
import { z } from "zod";
import { answerValues, chartAxes, QuestionnaireAnswerError, scoreQuestionnaire, type QuestionnaireConfig, type QuestionnaireResult } from "@/modules/questionnaire";
import { sealCompareToken } from "./compare-token";
import type { CipherContext, HouseActionResult, HouseClient, HouseErrorCode, SubmitAnswersResult } from "../types";
import { withDbDigest } from "@/server/db-error";

/** Código do Postgres/PostgREST → motivo exibido. Qualquer outro vira `failed`. */
const errorByCode: Record<string, HouseErrorCode> = {
  "42501": "not_active", // não liberado, sem perfil ou sem sessão
  P0002: "unavailable", // casa inexistente ou inativa
  "23505": "already_accepted", // outra casa já aceita
  C7602: "removed_by_coordination", // a coordenação encerrou a casa da pessoa
  C7605: "window_closed", // a janela de transferência de casa está fechada (ADR 0016)
  C7604: "house_conflict", // a casa mudou (troca da coordenação) enquanto a pessoa trocava
  "54000": "rate_limited", // pedido de análise renovado há pouco
};

/** Motivo técnico de uma recusa do banco, só para o log (#313): código do Postgres e status HTTP do PostgREST. */
export type RefusalDetail = { code?: string; status?: number };

/** Chamado só quando o banco recusou. Quem registra decide o que fazer; nunca vai ao navegador. */
export type OnRefusal = (detail: RefusalDetail) => void;

/**
 * Extrai do erro do banco SÓ o código (ex.: `22023`, `PGRST202`) e o status. A mensagem, os detalhes e a dica
 * ficam de fora: podem citar valores da requisição. Código fora do formato ou status fora de 100-599 é descartado.
 */
export function refusalDetail(error: unknown, status: unknown): RefusalDetail {
  const raw = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  const detail: RefusalDetail = {};
  if (typeof raw === "string" && /^[A-Za-z0-9]{1,16}$/.test(raw)) detail.code = raw;
  if (typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599) detail.status = status;
  return detail;
}

function errorCode(error: unknown): HouseErrorCode {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  // Só chave própria do mapa (#374): um código `constructor` não pode devolver o que o Object herda.
  return typeof code === "string" && Object.hasOwn(errorByCode, code) ? errorByCode[code]! : "failed";
}

/**
 * Aceita a casa. `input` vem do navegador: só `{ houseId, joinMethod }`, e o id precisa ser de
 * uma casa da config. A versão do termo é a do questionário carregado no servidor (nunca do
 * cliente) e só vai no `questionnaire`. O banco confere quem chama, a casa, o aceite dessa
 * versão do termo e se a coordenação tirou a pessoa de uma casa (`accept_house`).
 */
export async function acceptHouse(
  client: HouseClient,
  input: unknown,
  houseIds: readonly string[],
  termVersion: string,
  onRefusal?: OnRefusal,
): Promise<HouseActionResult> {
  const parsed = z
    .strictObject({
      houseId: z.string().refine((id) => houseIds.includes(id)),
      joinMethod: z.enum(["self", "questionnaire"]),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "failed" };
  const { error, status } = await client.rpc("accept_house", {
    p_house_key: parsed.data.houseId,
    p_join_method: parsed.data.joinMethod,
    p_term_version: parsed.data.joinMethod === "questionnaire" ? termVersion : null,
  });
  if (!error) return { ok: true };
  onRefusal?.(refusalDetail(error, status));
  return { ok: false, error: errorCode(error) };
}

/**
 * Registra o aceite do termo do questionário. A versão que a pessoa leu precisa ser a do
 * questionário carregado no servidor; se o arquivo mudou no meio, ela recarrega a página.
 */
export async function recordConsent(client: HouseClient, input: unknown, currentVersion: string, onRefusal?: OnRefusal): Promise<HouseActionResult> {
  const parsed = z.strictObject({ termVersion: z.string().max(32) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "failed" };
  if (parsed.data.termVersion !== currentVersion) return { ok: false, error: "stale_consent" };
  const { error, status } = await client.rpc("record_questionnaire_consent", { p_term_version: currentVersion });
  if (!error) return { ok: true };
  onRefusal?.(refusalDetail(error, status));
  return { ok: false, error: errorCode(error) };
}

/** Onde o totem e as respostas moram (viram o AAD da cifragem, ADR 0003 §3): a linha é a da pessoa. */
export const totemContext = (profileId: string): CipherContext => ({ table: "questionnaire_results", column: "totem_enc", rowId: profileId });
export const scoresContext = (profileId: string): CipherContext => ({ table: "questionnaire_results", column: "scores_enc", rowId: profileId });
/** As últimas respostas do questionário moram no resultado (#256): AAD com a linha da pessoa. */
export const savedAnswersContext = (profileId: string): CipherContext => ({ table: "questionnaire_results", column: "answers_enc", rowId: profileId });
export const answersContext = (profileId: string): CipherContext => ({ table: "house_analysis_requests", column: "answers_enc", rowId: profileId });

/** O que o envio das respostas precisa do servidor: o questionário real, a pessoa da sessão e a assinatura. */
export type SubmitContext = {
  questionnaire: QuestionnaireConfig;
  houseIds: readonly string[];
  /** Id da pessoa da sessão (nunca vem do navegador): o banco confere com `auth.uid()`. */
  userId: string;
  /** Segundos desde 1970 (injetado para o teste). */
  nowSeconds: number;
  sign(message: string): string;
  /** Cifra o valor com o esquema do ADR 0003 (AES-256-GCM; o contexto vira o AAD). */
  encrypt(plaintext: string, context: CipherContext): Promise<string>;
  /** Recusa do banco ao gravar o resultado: só o código e o status, para o log (#313). Nunca mensagem nem respostas. */
  onRefusal?: OnRefusal;
};

/**
 * Pontua as respostas NO SERVIDOR e grava o resultado (ADR 0014 §1). O navegador manda só as
 * respostas; nunca casa, totem, versão do termo nem id. O resultado vai ao banco assinado, e o
 * banco só o aceita para a pessoa da sessão: pela API direta, o navegador não impõe resultado.
 * As respostas não são guardadas (sem empate, não há pedido de análise). Totem e notas vão CIFRADOS
 * (ADR 0003; AAD tabela.coluna.id-da-pessoa) e a assinatura cobre o valor cifrado.
 */
export async function submitQuestionnaire(client: HouseClient, input: unknown, ctx: SubmitContext): Promise<SubmitAnswersResult> {
  const parsed = z.strictObject({ answers: z.record(z.string(), z.literal([...answerValues])) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "failed" };
  let result: QuestionnaireResult;
  try {
    result = scoreQuestionnaire(ctx.questionnaire, parsed.data.answers);
  } catch (error) {
    if (error instanceof QuestionnaireAnswerError) return { ok: false, error: "failed" };
    throw error;
  }
  const { userId, nowSeconds, questionnaire: { consentTermVersion: term } } = ctx;
  if (!ctx.houseIds.includes(result.houseId)) return { ok: false, error: "failed" };
  const totemEnc = await ctx.encrypt(result.totem, totemContext(userId));
  const scoresEnc = await ctx.encrypt(JSON.stringify(result.scores), scoresContext(userId));
  // A última resposta válida fica guardada, cifrada (AAD da linha da pessoa), para a troca de casa; a assinatura a cobre.
  const answersEnc = await ctx.encrypt(JSON.stringify(parsed.data.answers), savedAnswersContext(userId));
  const signature = ctx.sign(`result|${userId}|${term}|${result.houseId}|${totemEnc}|${scoresEnc}|${nowSeconds}|${answersEnc}`);
  const { error, status } = await client.rpc("record_questionnaire_result", {
    p_term_version: term,
    p_house_key: result.houseId,
    p_totem_enc: totemEnc,
    p_scores_enc: scoresEnc,
    p_issued_at: nowSeconds,
    p_signature: signature,
    p_answers_enc: answersEnc,
  });
  if (error) {
    ctx.onRefusal?.(refusalDetail(error, status));
    return refusedSubmit(client, error, ctx);
  }
  // A pessoa vê só o perfil dos eixos da casa; o totem e as notas dos outros eixos ficam internos.
  return {
    ok: true,
    outcome: "recorded",
    houseId: result.houseId,
    chart: chartAxes(ctx.questionnaire, result.scores, ["house1", "house2"]),
    // O mapa das casas só vai depois das respostas, para as zonas do gráfico (#201); a chave dos itens segue no servidor.
    byPoles: ctx.questionnaire.houseByPoles,
    // As respostas não são guardadas; a comparação de casas as recebe de volta por este token, cifrado para a pessoa.
    compareToken: await sealCompareToken(parsed.data.answers, userId, nowSeconds, ctx.encrypt),
  };
}

/** Janela da renovação do pedido aberto: a mesma de `request_house_analysis` no banco (1 hora, #172). */
const analysisRenewalWindowSeconds = 3600;

/**
 * Recusa do envio com o motivo para a tela (#199). O banco só confere o termo da pessoa (22023) neste
 * caminho, e a tela o trata como termo a reler. No limite de renovação, calcula quanto falta a partir
 * da abertura do pedido aberto da própria pessoa; sem pedido legível, a recusa vai sem tempo.
 */
async function refusedSubmit(client: HouseClient, error: unknown, ctx: SubmitContext): Promise<SubmitAnswersResult> {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "22023") return { ok: false, error: "stale_consent" };
  const reason = errorCode(error);
  if (reason !== "rate_limited") return { ok: false, error: reason };
  const retryAfterSeconds = await secondsUntilRenewal(client, ctx);
  return retryAfterSeconds === undefined ? { ok: false, error: reason } : { ok: false, error: reason, retryAfterSeconds };
}

async function secondsUntilRenewal(client: HouseClient, ctx: SubmitContext): Promise<number | undefined> {
  const { data, error } = await client
    .from("house_analysis_requests")
    .select("created_at")
    .eq("profile_id", ctx.userId)
    .eq("status", "open")
    .maybeSingle();
  if (error) return undefined;
  const row = z.object({ created_at: z.string() }).nullable().safeParse(data);
  if (!row.success || row.data === null) return undefined;
  const openedAtSeconds = Date.parse(row.data.created_at) / 1000;
  const remaining = Math.ceil(openedAtSeconds + analysisRenewalWindowSeconds - ctx.nowSeconds);
  return Number.isFinite(remaining) && remaining > 0 ? remaining : undefined;
}

const acceptedRow = z.object({ house_key: z.string() }).nullable();

/**
 * A casa aceita de quem está logado (id da config), ou null. Lê só o próprio vínculo de casa
 * (`house_members`, ADR 0011): a chave da casa no banco é o id da config.
 */
export async function readAcceptedHouse(client: HouseClient, userId: string, houseIds: readonly string[]): Promise<string | null> {
  const { data, error } = await client
    .from("house_members")
    .select("house_key")
    .eq("profile_id", userId)
    .is("left_at", null)
    .not("accepted_at", "is", null)
    .maybeSingle();
  if (error) throw withDbDigest(new Error(`house_read_failed:${errorCode(error)}`), error);
  const row = acceptedRow.parse(data);
  return row && houseIds.includes(row.house_key) ? row.house_key : null;
}

const windowRow = z.nullable(z.object({ is_open: z.boolean() }));

/**
 * Se a janela de transferência de casa está aberta (ADR 0016), lida do banco com a sessão da pessoa. Sem
 * linha, fechada. A decisão de trocar ou não é do banco (`accept_house`); isto só mostra ou esconde o link.
 */
export async function readTransferWindow(client: HouseClient): Promise<boolean> {
  const { data, error } = await client.from("house_transfer_window").select("is_open").maybeSingle();
  if (error) throw withDbDigest(new Error(`transfer_window_read_failed:${errorCode(error)}`), error);
  return windowRow.parse(data)?.is_open ?? false;
}
