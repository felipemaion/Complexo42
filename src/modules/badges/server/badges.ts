// Medalhas (#35, #503). O cliente com o JWT de quem está logado (R14) chama as funções do banco, que decidem quem
// pode (`app.can_manage_badges`, R15) e gravam o audit. A imagem é convertida em memória, cifrada com o AAD da linha
// e gravada. Só o código curto do erro sobe; nome, descrição, justificativa e imagem nunca vão para o log (R11).
import "server-only";
import { z } from "zod";
import { range, readAllPages } from "@/lib/read-pages";
import type { HouseClient } from "@/modules/houses";
import { lookupOwn } from "@/lib/lookup-own";
import { effectiveScopeRole, scopeRoleNames } from "@/lib/scope-roles";
import { detectPhotoType } from "@/modules/profiles";
import { decryptField, encryptField } from "@/server/crypto";
import { withDbDigest } from "@/server/db-error";
import { log as appLog, type Logger } from "@/server/log";
import { parseBadgeForm, parseReason, parseThreshold, type AwardPref } from "../domain/badge-form";
import { badgeImageLimits, type BadgeCrop } from "../domain/badge-image";
import { makeBadgeImage } from "./badge-image";

export type BadgeError = "invalid" | "forbidden" | "duplicate" | "failed" | "type" | "large" | "unreadable" | "limit";
type Result<T extends object = object> = ({ ok: true } & T) | { ok: false; error: BadgeError };

const errorByCode: Record<string, BadgeError> = { "42501": "forbidden", "22023": "invalid", "23505": "duplicate", PT429: "limit" };

function errorOf(error: unknown): BadgeError {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return lookupOwn(errorByCode, code) ?? "failed";
}

const invalid = { ok: false, error: "invalid" } as const;

export type ImageDeps = { encrypt: typeof encryptField; decrypt: typeof decryptField; make: typeof makeBadgeImage; log: Logger };
const imageDeps: ImageDeps = { encrypt: encryptField, decrypt: decryptField, make: makeBadgeImage, log: appLog };
export type ImageUpload = { bytes: Uint8Array; crop: BadgeCrop };

const aad = (badgeId: string) => ({ table: "badge_images", column: "image_enc", rowId: badgeId });

/**
 * Do envio à imagem cifrada da medalha `badgeId`. A cota (20 por hora, no banco) se paga ANTES de converter: a imagem
 * quebrada ou pesada também a consome. O que não é JPEG, PNG ou WebP nem chega lá.
 */
async function sealImage(client: HouseClient, badgeId: string, image: ImageUpload, deps: ImageDeps): Promise<Result<{ sealed: string }>> {
  if (image.bytes.length > badgeImageLimits.maxUploadBytes) return { ok: false, error: "large" };
  if (detectPhotoType(image.bytes) === null) return { ok: false, error: "type" };
  const reserved = await client.rpc("reserve_badge_image_upload", {});
  if (reserved.error) return { ok: false, error: errorOf(reserved.error) };
  const made = await deps.make(image.bytes, image.crop);
  if (!made.ok) return { ok: false, error: made.reason };
  try {
    return { ok: true, sealed: await deps.encrypt(made.webp.toString("base64"), aad(badgeId)) };
  } catch {
    deps.log.error("badge_image_encrypt_failed");
    return { ok: false, error: "failed" };
  }
}

export async function createBadge(
  client: HouseClient,
  input: { unitId: string; name: string; description: string; threshold?: string },
  image: ImageUpload,
  deps: ImageDeps = imageDeps,
): Promise<Result<{ id: string }>> {
  const form = parseBadgeForm(input);
  const limit = parseThreshold(input.threshold);
  if (!form.ok || !limit.ok || !z.guid().safeParse(input.unitId).success) return invalid;
  // O id nasce aqui porque a cifra da imagem é presa a ele.
  const id = crypto.randomUUID();
  const sealed = await sealImage(client, id, image, deps);
  if (!sealed.ok) return sealed;
  const { name, description } = form.badge;
  const { error } = await client.rpc("create_badge", {
    p_id: id, p_unit: input.unitId, p_name: name, p_description: description, p_image_enc: sealed.sealed,
    ...(limit.threshold !== null && { p_threshold: limit.threshold }),
  });
  return error ? { ok: false, error: errorOf(error) } : { ok: true, id };
}

export async function replaceBadgeImage(client: HouseClient, badgeId: string, image: ImageUpload, deps: ImageDeps = imageDeps): Promise<Result> {
  if (!z.guid().safeParse(badgeId).success) return invalid;
  const sealed = await sealImage(client, badgeId, image, deps);
  if (!sealed.ok) return sealed;
  const { error } = await client.rpc("set_badge_image", { p_badge: badgeId, p_image_enc: sealed.sealed });
  return error ? { ok: false, error: errorOf(error) } : { ok: true };
}

/**
 * A imagem (WebP) de uma medalha, lida com o cliente de quem pede. `null`: a medalha não existe ou quem pede não pode
 * vê-la (o mesmo resultado). `"default"` ou `"mission"` (a automática de missão, #434): existe e não tem imagem
 * legível, e a rota mostra o desenho padrão dela. Erro de leitura SOBE.
 */
export async function loadBadgeImage(client: HouseClient, badgeId: string, deps: ImageDeps = imageDeps): Promise<Buffer | "default" | "mission" | null> {
  const parsed = z.guid().safeParse(badgeId);
  if (!parsed.success) return null;
  const id = parsed.data;
  const badge = await client.from("badges").select("rule_type").eq("id", id).maybeSingle();
  if (badge.error) throw withDbDigest(new Error("badge_read_failed"), badge.error);
  if (!badge.data) return null;
  const fallback = z.object({ rule_type: z.literal("team_mission_completed") }).safeParse(badge.data).success ? "mission" : "default";
  const row = await client.from("badge_images").select("image_enc").eq("badge_id", id).maybeSingle();
  if (row.error) throw withDbDigest(new Error("badge_image_read_failed"), row.error);
  const found = z.object({ image_enc: z.string() }).safeParse(row.data);
  if (!found.success) return fallback;
  try {
    const webp = Buffer.from(await deps.decrypt(found.data.image_enc, aad(id)), "base64");
    if (detectPhotoType(webp) === "webp") return webp;
  } catch {
    // Cai no aviso abaixo, sem o motivo técnico.
  }
  deps.log.warn("badge_image_decrypt_failed", { column: "image_enc" });
  return fallback;
}

export async function grantBadge(client: HouseClient, input: { badgeId: string; profileId: string; reason: string }): Promise<Result> {
  const reason = parseReason(input.reason);
  if (reason === null || !z.guid().safeParse(input.badgeId).success || !z.guid().safeParse(input.profileId).success) return invalid;
  const { error } = await client.rpc("grant_badge", { p_badge: input.badgeId, p_profile: input.profileId, p_reason: reason });
  return error ? { ok: false, error: errorOf(error) } : { ok: true };
}

export async function revokeBadge(client: HouseClient, input: { awardId: string; reason: string }): Promise<Result> {
  const reason = parseReason(input.reason);
  if (reason === null || !z.guid().safeParse(input.awardId).success) return invalid;
  const { error } = await client.rpc("revoke_badge", { p_award: input.awardId, p_reason: reason });
  return error ? { ok: false, error: errorOf(error) } : { ok: true };
}

const roleRows = z.array(z.object({ role: z.string(), unit: z.object({ id: z.string(), path: z.string(), type: z.object({ key: z.string() }) }) }));
const unitRows = z.array(z.object({ id: z.string(), name: z.string(), path: z.string() }));
const badgeRows = z.array(z.object({ id: z.string(), scope_unit_id: z.string(), name: z.string(), description: z.string(), rule_type: z.string(), rule_params: z.object({ points: z.number() }).nullable() }));

export type BadgeUnit = { id: string; name: string };
/** `rule` diferente de `manual`: concedida pelo sistema (#434, #36); não se concede na mão. `threshold`: o limite de pontos. */
export type ManagedBadge = { id: string; name: string; description: string; unitName: string; rule: string; threshold: number | null };

/**
 * Só conforto (R15): as unidades em que a pessoa é monitor ou gestor (com as de baixo, equipes incluídas) e as
 * medalhas delas. Quem pode de fato é o banco. Falha na leitura: nada para mostrar.
 */
export async function readManagedBadges(client: HouseClient, userId: string): Promise<{ units: BadgeUnit[]; badges: ManagedBadge[] }> {
  const none = { units: [], badges: [] };
  const roles = await client
    .from("role_assignments")
    .select("role,unit:units!inner(id,path,type:unit_types!inner(key))")
    .eq("profile_id", userId)
    .in("role", [...scopeRoleNames])
    .is("revoked_at", null);
  const parsed = roles.error ? null : roleRows.safeParse(roles.data);
  if (!parsed?.success) return none;
  const mine = parsed.data.filter((row) => effectiveScopeRole(row.role, row.unit.type.key) !== null);
  if (mine.length === 0) return none;
  // Por páginas (#685): cada equipe é uma linha de `units` e pode ter medalha; o PostgREST corta sem avisar.
  const all = await readAllPages((from, to) =>
    range(client.from("units").select("id,name,path").eq("status", "active").order("path", { ascending: true }).order("id", { ascending: true }), from, to),
  );
  const units = all.error ? null : unitRows.safeParse(all.data);
  if (!units?.success) return none;
  const roots = mine.map((row) => row.unit.path);
  const inScope = units.data.filter((unit) => roots.some((root) => unit.path === root || unit.path.startsWith(`${root}.`)));
  const nameById = new Map(inScope.map((unit) => [unit.id, unit.name]));
  // A RLS mostra o catálogo inteiro a todo membro: o recorte do escopo é feito aqui, sem mandar a lista de unidades na URL.
  const catalog = await readAllPages((from, to) =>
    range(client.from("badges").select("id,scope_unit_id,name,description,rule_type,rule_params").order("name", { ascending: true }).order("id", { ascending: true }), from, to),
  );
  const badges = catalog.error ? null : badgeRows.safeParse(catalog.data);
  if (!badges?.success) return none;
  return {
    units: inScope.map(({ id, name }) => ({ id, name })),
    badges: badges.data.flatMap((b) => {
      const unitName = nameById.get(b.scope_unit_id);
      return unitName === undefined ? [] : [{ id: b.id, name: b.name, description: b.description, unitName, rule: b.rule_type, threshold: b.rule_params?.points ?? null }];
    }),
  };
}

/** Quantas concessões a tela da medalha mostra, das mais novas para as mais velhas. */
export const awardsShown = 200;

const awardRows = z.array(
  z.object({
    id: z.string(),
    profile_id: z.string(),
    seq: z.number(),
    awarded_at: z.string(),
    reason: z.string(),
    revoked_at: z.string().nullable(),
    revoked_reason: z.string().nullable(),
  }),
);
const nameRows = z.array(z.object({ id: z.string(), display_name_enc: z.string().nullable() }));

type Decrypt = (value: string, context: { table: string; column: string; rowId: string }) => Promise<string>;

export type Award = {
  id: string;
  profileId: string;
  /** O nome decifrado, ou nulo se quem olha não pode mais ler o perfil. */
  name: string | null;
  seq: number;
  awardedAt: string;
  reason: string;
  revokedAt: string | null;
  revokedReason: string | null;
};
export type BadgeDetail = ManagedBadge & { awards: Award[] };

/** A medalha do escopo de quem chama, com quem a recebeu. Fora do escopo, inexistente ou qualquer falha: nulo. */
export async function readBadge(client: HouseClient, userId: string, badgeId: string, decrypt: Decrypt): Promise<BadgeDetail | null> {
  const badge = (await readManagedBadges(client, userId)).badges.find((b) => b.id === badgeId);
  if (!badge) return null;
  const given = await client
    .from("profile_badges")
    .select("id,profile_id,seq,awarded_at,reason,revoked_at,revoked_reason")
    .eq("badge_id", badge.id)
    .order("seq", { ascending: false })
    .limit(awardsShown);
  const awards = given.error ? null : awardRows.safeParse(given.data);
  if (!awards?.success) return null;
  let names = new Map<string, string>();
  if (awards.data.length > 0) {
    // Pela função `profile_names` (a mesma visibilidade da RLS de `profiles`): os ids vão no corpo, não na URL, que
    // com 200 deles passaria perto do limite do proxy. `awardsShown` fica bem abaixo do teto dela (1000).
    const people = await client.rpc("profile_names", { p_ids: [...new Set(awards.data.map((a) => a.profile_id))] });
    const rows = people.error ? null : nameRows.safeParse(people.data);
    if (!rows?.success) return null;
    const read = await Promise.all(
      rows.data.map(async (row): Promise<[string, string] | null> => {
        if (!row.display_name_enc) return null;
        try {
          return [row.id, await decrypt(row.display_name_enc, { table: "profiles", column: "display_name_enc", rowId: row.id })];
        } catch {
          return null;
        }
      }),
    );
    names = new Map(read.filter((entry) => entry !== null));
  }
  return {
    ...badge,
    awards: awards.data.map((a) => ({
      id: a.id,
      profileId: a.profile_id,
      name: names.get(a.profile_id) ?? null,
      seq: a.seq,
      awardedAt: a.awarded_at,
      reason: a.reason,
      revokedAt: a.revoked_at,
      revokedReason: a.revoked_reason,
    })),
  };
}

const heldRows = z.array(z.object({ badge_id: z.string() }));

/** O que dá para conceder a esta pessoa: as medalhas do escopo que ela não tem agora. Nunca a si mesmo. */
export async function readGrantableBadges(client: HouseClient, userId: string, profileId: string): Promise<ManagedBadge[]> {
  if (userId === profileId) return [];
  const { badges } = await readManagedBadges(client, userId);
  if (badges.length === 0) return [];
  const held = await client.from("profile_badges").select("badge_id").eq("profile_id", profileId).is("revoked_at", null);
  const rows = held.error ? null : heldRows.safeParse(held.data);
  if (!rows?.success) return [];
  const has = new Set(rows.data.map((row) => row.badge_id));
  return badges.filter((badge) => badge.rule === "manual" && !has.has(badge.id));
}

const medalShape = {
  award_id: z.guid(),
  badge_id: z.guid(),
  name: z.string(),
  description: z.string(),
  unit_name: z.string(),
  seq: z.number(),
  awarded_at: z.string(),
  reason: z.string(),
};

export type Medal = { awardId: string; badgeId: string; name: string; description: string; unitName: string; seq: number; awardedAt: string; reason: string };

function medalOf(row: z.infer<z.ZodObject<typeof medalShape>>): Medal {
  const { award_id, badge_id, unit_name, awarded_at, name, description, seq, reason } = row;
  return { awardId: award_id, badgeId: badge_id, name, description, unitName: unit_name, seq, awardedAt: awarded_at, reason };
}

/**
 * As medalhas que o perfil de uma pessoa mostra a quem está logado (#37). O banco decide tudo (`public_profile_badges`).
 * Nulo é falha de leitura: a tela avisa, em vez de afirmar que não há medalha.
 */
export async function readProfileBadges(client: HouseClient, profileId: string): Promise<Medal[] | null> {
  if (!z.guid().safeParse(profileId).success) return null;
  const { data, error } = await client.rpc("public_profile_badges", { p_id: profileId });
  const rows = error ? null : z.array(z.object(medalShape)).safeParse(data ?? []);
  return rows?.success ? rows.data.map(medalOf) : null;
}

export type OwnMedal = Medal & { shown: boolean };

/** As próprias medalhas ativas, na ordem do perfil, com a escolha de mostrar. Nulo é falha de leitura. */
export async function readMyBadges(client: HouseClient): Promise<OwnMedal[] | null> {
  const { data, error } = await client.rpc("my_badges", {});
  const rows = error ? null : z.array(z.object({ ...medalShape, shown: z.boolean() })).safeParse(data ?? []);
  return rows?.success ? rows.data.map((row) => ({ ...medalOf(row), shown: row.shown })) : null;
}

export async function saveAwardPrefs(client: HouseClient, prefs: readonly AwardPref[]): Promise<Result> {
  const { error } = await client.rpc("set_my_award_prefs", { p_awards: prefs.map((p) => p.awardId), p_shown: prefs.map((p) => p.shown) });
  return error ? { ok: false, error: errorOf(error) } : { ok: true };
}
