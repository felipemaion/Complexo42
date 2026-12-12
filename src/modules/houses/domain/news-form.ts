// Formulário de publicar novidade (#307). Função pura: confere a forma antes de ir ao banco, que repete as mesmas
// regras (título até 80, texto até 280, sem `<` nem `>`, link só https com domínio, validade de hoje a 90 dias).
// A casa (ADR 0022) vem na mesma opção da unidade, `unidade|casa`: só o líder dela publica, e o banco confere.
import { safeNewsLink } from "./news-feed";

export type NewsFormValue = { unitId: string; title: string; body: string; link: string | null; expiresAt: string | null; houseKey: string | null };
export type NewsFormResult = { ok: true; value: NewsFormValue } | { ok: false; error: "invalid" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const HOUSE = /^[a-z0-9-]{1,40}$/;
/** O teto do banco: 90 dias depois de publicar. */
export const newsMaxDays = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Folga contra a diferença de relógio entre o app e o Postgres: o teto fica 60 s antes dos 90 dias do banco. */
const CLOCK_SKEW_MS = 60 * 1000;

function text(raw: unknown): string | null {
  return typeof raw === "string" ? raw.trim() : null;
}

/**
 * Fim do dia em Brasília (sem horário de verão desde 2019); `null` se a data não existe, já passou ou começa depois do
 * teto. No último dia, vale até o teto (agora + 90 dias − 60 s), que o banco aceita mesmo com o relógio um pouco à frente.
 */
function endOfDay(day: string, now: Date): string | null {
  const match = DAY.exec(day);
  if (!match) return null;
  const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(Date.UTC(year, month - 1, date));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== date) return null;
  const iso = `${day}T23:59:59-03:00`;
  const limit = now.getTime() + newsMaxDays * DAY_MS - CLOCK_SKEW_MS;
  if (new Date(iso).getTime() <= now.getTime() || new Date(`${day}T00:00:00-03:00`).getTime() > limit) return null;
  return new Date(iso).getTime() > limit ? new Date(limit).toISOString() : iso;
}

/** O padrão de validade quando a pessoa não escolhe (o mesmo do banco). */
export const newsDefaultDays = 14;

/** O dia (AAAA-MM-DD) de um instante no calendário de Brasília (UTC−3, sem horário de verão desde 2019). */
function brasiliaDay(at: number): string {
  return new Date(at - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** Os limites do campo de data: de hoje até 90 dias, e 14 dias já preenchidos. */
export function newsDateBounds(now: Date = new Date()): { min: string; max: string; initial: string } {
  const at = now.getTime();
  return { min: brasiliaDay(at), max: brasiliaDay(at + newsMaxDays * DAY_MS - CLOCK_SKEW_MS), initial: brasiliaDay(at + newsDefaultDays * DAY_MS) };
}

/** Lê os campos do formulário (`unidade`, `titulo`, `texto`, `link`, `validade`); qualquer coisa fora da regra é "invalid". */
export function parseNewsForm(raw: Record<string, unknown>, now: Date = new Date()): NewsFormResult {
  const [unit, house, ...rest] = (text(raw.unidade) ?? "").split("|");
  const title = text(raw.titulo);
  const body = text(raw.texto);
  const link = text(raw.link);
  const day = text(raw.validade);
  const invalid: NewsFormResult = { ok: false, error: "invalid" };
  if (unit === undefined || !UUID.test(unit) || rest.length > 0 || (house !== undefined && !HOUSE.test(house))) return invalid;
  if (title === null || title.length < 1 || title.length > 80 || /[<>]/.test(title)) return invalid;
  if (body === null || body.length < 1 || body.length > 280 || /[<>]/.test(body)) return invalid;
  if (link === null || day === null) return invalid;
  if (link !== "" && safeNewsLink(link) === null) return invalid;
  const expiresAt = day === "" ? null : endOfDay(day, now);
  if (day !== "" && expiresAt === null) return invalid;
  return { ok: true, value: { unitId: unit, title, body, link: link === "" ? null : link, expiresAt, houseKey: house ?? null } };
}
