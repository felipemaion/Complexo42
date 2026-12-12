"use server";
// Server actions da tela de regiões (#528, ADR 0020). Só composição: sessão (JWT, R14), leitura do pedido e o serviço do
// módulo. O banco decide quem pode (R15). O e-mail não vai para o log nem para a URL (R11).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AccessError, grantRoleByEmail } from "@/modules/access";
import {
  REGIONS_PATH,
  REGION_FIELDS,
  createRegion,
  isOwnEmail,
  listDistricts,
  parseCoordinatorRequest,
  parseCoverageRequest,
  parseCreateRegionRequest,
  parseStateCoverageRequest,
  regionsErrorHref,
  regionsHref,
  runCoverage,
  runStateCoverage,
  type CoordinatorState,
  type CoverageResult,
  type Place,
  type StateCoverageResult,
} from "@/modules/regions";
import { sessionHouseClient } from "@/modules/houses";
import { HOME_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

export async function createRegionAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(HOME_PATH);
  const parsed = parseCreateRegionRequest(formData);
  const stateParam = formData.get(REGION_FIELDS.state);
  if (!parsed.ok) redirect(regionsErrorHref(stateParam, parsed.error));
  const result = await createRegion(client, parsed.request);
  if (!result.ok) {
    log.warn("region_create_refused", { reason: result.error });
    redirect(regionsErrorHref(stateParam, result.error));
  }
  revalidatePath(REGIONS_PATH);
  redirect(`${regionsHref(parsed.request.stateId, result.id)}&criada=1`);
}

/**
 * Nomeia o coordenador da região: o papel de gestor (manager) nela, pelo `grant_role_by_email`. O próprio e-mail vira a
 * mensagem `self` (o banco recusa de forma neutra; quem nomeia o gestor estadual numa região é a nacional, #528). Para
 * o e-mail de outra pessoa a resposta continua neutra.
 */
export async function nameRegionCoordinatorAction(_state: CoordinatorState, formData: FormData): Promise<CoordinatorState> {
  const { client } = await requireUserClient();
  const parsed = parseCoordinatorRequest(formData);
  if (!parsed.ok) return { status: "error", error: parsed.error };
  const { data } = await client.auth.getUser();
  if (isOwnEmail(parsed.request.email, data.user?.email)) return { status: "error", error: "self" };
  try {
    await grantRoleByEmail(client, { email: parsed.request.email, role: "manager", unitId: parsed.request.regionId });
  } catch (err) {
    if (err instanceof AccessError && (err.code === "forbidden" || err.code === "rate_limited")) {
      return { status: "error", error: err.code };
    }
    log.error("region_coordinator_failed", { reason: err instanceof AccessError ? err.code : "unknown" });
    return { status: "error", error: "failed" };
  }
  return { status: "done" };
}

/** Prévia das áreas (`p_dry_run`): nada fica gravado. O pedido vem do form cliente e é relido aqui. */
export async function previewCoverageAction(raw: unknown): Promise<CoverageResult> {
  return coverage(raw, true);
}

/** Grava as áreas e move quem mora nelas; equipe mista sem decisão volta como `decision_required` (PT409). */
export async function saveCoverageAction(raw: unknown): Promise<CoverageResult> {
  const result = await coverage(raw, false);
  if (result.ok) revalidatePath(REGIONS_PATH);
  return result;
}

/** Os distritos de um município; erro: lista vazia e um log sem dado pessoal. */
export async function districtsAction(municipality: number): Promise<Place[]> {
  const client = await sessionHouseClient();
  if (!client) return [];
  try {
    return await listDistricts(client, municipality);
  } catch {
    log.warn("region_districts_failed", { reason: "read" });
    return [];
  }
}

async function coverage(raw: unknown, dryRun: boolean): Promise<CoverageResult> {
  const client = await sessionHouseClient();
  if (!client) return { ok: false, error: "forbidden" };
  const parsed = parseCoverageRequest(raw);
  if (!parsed.ok) return parsed;
  try {
    const result = await runCoverage(client, parsed.request, dryRun);
    if (!result.ok && result.error === "failed") log.error("region_coverage_failed", { reason: "rpc", dryRun });
    return result;
  } catch {
    log.error("region_coverage_failed", { reason: "read", dryRun });
    return { ok: false, error: "failed" };
  }
}

/** Mapa do estado (#541): a prévia ao vivo de todas as regiões de uma vez (`p_dry_run`); nada fica gravado. */
export async function previewStateCoverageAction(raw: unknown): Promise<StateCoverageResult> {
  return stateCoverage(raw, true);
}

/** Grava a divisão do estado inteira numa transação; equipe mista sem decisão volta como `decision_required` (PT409). */
export async function saveStateCoverageAction(raw: unknown): Promise<StateCoverageResult> {
  const result = await stateCoverage(raw, false);
  if (result.ok) revalidatePath(REGIONS_PATH);
  return result;
}

async function stateCoverage(raw: unknown, dryRun: boolean): Promise<StateCoverageResult> {
  const client = await sessionHouseClient();
  if (!client) return { ok: false, error: "forbidden" };
  const parsed = parseStateCoverageRequest(raw);
  if (!parsed.ok) return parsed;
  try {
    const result = await runStateCoverage(client, parsed.request, dryRun);
    if (!result.ok && result.error === "failed") log.error("state_coverage_failed", { reason: "rpc", dryRun });
    return result;
  } catch {
    log.error("state_coverage_failed", { reason: "read", dryRun });
    return { ok: false, error: "failed" };
  }
}
