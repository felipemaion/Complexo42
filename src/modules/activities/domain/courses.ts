// Cursos da casa (#740, ADR 0026). Regras puras de tela: só conforto (R15). Quem decide é o banco (`create_course`,
// `update_course`, `house_courses`), que repete a regra do link e da abertura.
import { z } from "zod";
import { activityDescriptionMaxLength, activityTitleMaxLength, parsePointsField, type ActivityCall, type ResponseStatus } from "./activities";

export type CourseFormat = "video" | "online" | "in_person";
export type CourseAudience = "house" | "unit" | "state" | "national";
export type CourseHosts = Readonly<Record<"video" | "online", readonly string[]>>;

export type Course = {
  id: string;
  unitId: string;
  unitName: string;
  house: string | null;
  title: string;
  description: string | null;
  dueOn: string;
  status: "open" | "closed" | "cancelled";
  format: CourseFormat;
  audience: CourseAudience;
  /** Nulo fora da janela da aula online (ADR 0026 §5) e no presencial. */
  url: string | null;
  place: string | null;
  startsAt: string | null;
  endsAt: string | null;
  /** Obrigatório só para quem é da casa de origem. */
  required: boolean;
  response: ResponseStatus | null;
  canEdit: boolean;
  points: number;
  /** A medalha escolhida na publicação (#71). */
  badgeName: string | null;
  /** Só antes da primeira resposta. */
  pointsEditable: boolean;
};

export const courseFormats = ["video", "online", "in_person"] as const;
export const coursePlaceMaxLength = 120;
export const courseUrlMaxLength = 300;
/** O fuso do app é fixo (Brasília, sem horário de verão). */
const TIME_ZONE = "America/Sao_Paulo";
const OFFSET = "-03:00";
const LINK_EARLY_MS = 30 * 60_000;
const LINK_LATE_MS = 15 * 60_000;
const MAX_DURATION_MS = 12 * 60 * 60_000;

/** Só https, sem espaço, até 300 caracteres e host da lista do tipo; depois do host, só porta, "/", "?", "#" ou o fim. */
export function courseLinkOk(format: CourseFormat, url: string, hosts: CourseHosts): boolean {
  if (format === "in_person" || url.length > courseUrlMaxLength || !/^https:\/\/\S+$/.test(url)) return false;
  const host = /^https:\/\/([A-Za-z0-9.-]+)(?::\d+)?(?:[/?#]|$)/.exec(url)?.[1]?.toLowerCase();
  return host !== undefined && hosts[format].includes(host);
}

const uuid = z.uuid();
const date = z.iso.date();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const title = z.string().trim().min(3).max(activityTitleMaxLength);
const target = z.string().regex(/^[0-9a-f-]{36}\|[a-z0-9-]{1,63}$/i);

export function parseCourseForm(
  formData: FormData,
  options: { audiences: readonly CourseAudience[]; hosts: CourseHosts; points: readonly number[] },
): ActivityCall | null {
  const field = (name: string): string => {
    const value = formData.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  const action = field("acao");
  if (action !== "course_create" && action !== "course_update") return null;

  const name = title.safeParse(field("titulo"));
  const due = date.safeParse(field("prazo"));
  const description = field("descricao");
  const format = z.enum(courseFormats).safeParse(field("tipo"));
  const audience = field("abertura");
  if (!name.success || !due.success || !format.success || description.length > activityDescriptionMaxLength) return null;
  if (!options.audiences.some((a) => a === audience)) return null;

  const points = parsePointsField(formData.get("pontos"), options.points);
  if (points === null) return null;

  let url: string | null = null;
  let place: string | null = null;
  let starts: string | null = null;
  let ends: string | null = null;
  if (format.data !== "in_person") {
    url = field("link");
    if (!courseLinkOk(format.data, url, options.hosts)) return null;
  }
  if (format.data !== "video") {
    const day = date.safeParse(field("dia"));
    const from = time.safeParse(field("inicio"));
    const to = time.safeParse(field("fim"));
    if (!day.success || !from.success || !to.success) return null;
    starts = `${day.data}T${from.data}:00${OFFSET}`;
    ends = `${day.data}T${to.data}:00${OFFSET}`;
    const length = Date.parse(ends) - Date.parse(starts);
    if (!(length > 0 && length <= MAX_DURATION_MS)) return null;
  }
  if (format.data === "in_person") {
    place = field("local");
    if (place.length < 3 || place.length > coursePlaceMaxLength) return null;
  }

  const details = {
    p_title: name.data, p_description: description, p_due: due.data, p_format: format.data, p_audience: audience,
    p_url: url, p_place: place, p_starts: starts, p_ends: ends,
    ...(points !== undefined && { p_points: points }),
  };
  if (action === "course_update") {
    const id = uuid.safeParse(field("curso"));
    return id.success ? { action, rpc: "update_course", args: { p_activity: id.data, ...details } } : null;
  }
  const to = target.safeParse(field("alvo"));
  if (!to.success) return null;
  const [unit = "", house = ""] = to.data.split("|");
  if (!uuid.safeParse(unit).success) return null;
  const badge = field("medalha");
  if (badge !== "" && !uuid.safeParse(badge).success) return null;
  return { action, rpc: "create_course", args: { p_unit: unit, p_house: house, ...details, ...(badge && { p_badge: badge }) } };
}

/** "Cursos da casa" (obrigatórios) e "Abertos de outras casas" (optativos), na ordem que o banco mandou. */
export function splitCourses(courses: readonly Course[]): { required: Course[]; optional: Course[] } {
  return { required: courses.filter((c) => c.required), optional: courses.filter((c) => !c.required) };
}

/** O curso aberto de outra casa como convite em Novidades (#746): sem o link, que só sai em Minha casa (ADR 0026 §5). */
export type CourseInvite = Pick<Course, "id" | "title" | "house" | "format" | "dueOn" | "place" | "startsAt" | "endsAt" | "points" | "badgeName">;

/** Os optativos que a pessoa ainda pode fazer e não respondeu, do que acontece antes ao que acontece depois. */
export function openCourseInvites(courses: readonly Course[], now: Date): CourseInvite[] {
  const today = courseDayIso(now.toISOString());
  // O dia e, nele, o horário; o vídeo não tem horário e vai para o fim do dia do prazo.
  const order = (c: CourseInvite): string => (c.startsAt ? `${courseDayIso(c.startsAt)} ${courseWhen(c.startsAt, c.startsAt).start}` : `${c.dueOn} 24:00`);
  return courses
    .filter((c) => !c.required && !c.canEdit && c.status === "open" && c.response === null)
    .filter((c) => (c.endsAt ? now.getTime() < Date.parse(c.endsAt) : c.dueOn >= today))
    .map(({ id, title, house, format, dueOn, place, startsAt, endsAt, points, badgeName }) => ({ id, title, house, format, dueOn, place, startsAt, endsAt, points, badgeName }))
    .toSorted((a, b) => order(a).localeCompare(order(b)));
}

/** Para o atalho de Minha casa: os obrigatórios abertos que a pessoa ainda não entregou. */
export function coursesToDo(courses: readonly Course[]): number {
  return courses.filter((c) => c.required && c.status === "open" && (c.response === null || c.response === "doing")).length;
}

/** "Marcar como feito": aberto, ainda sem entrega e, na aula online e no presencial, depois do início. */
export function courseCanMark(course: Course, now: Date): boolean {
  if (course.status !== "open" || (course.response !== null && course.response !== "doing")) return false;
  return course.startsAt === null || now.getTime() >= Date.parse(course.startsAt);
}

/** O que mostrar no lugar do link: o botão, "aparece 30 minutos antes", "já terminou" ou nada (presencial). */
export function courseLinkState(course: Course, now: Date): "open" | "soon" | "ended" | "none" {
  if (course.url) return "open";
  if (course.format !== "online" || !course.startsAt || !course.endsAt) return "none";
  if (now.getTime() > Date.parse(course.endsAt) + LINK_LATE_MS) return "ended";
  return now.getTime() < Date.parse(course.startsAt) - LINK_EARLY_MS ? "soon" : "none";
}

const dayFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric" });
const hourFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Dia e horário em Brasília, para o texto e para preencher o formulário de edição. */
export function courseWhen(startsAt: string, endsAt: string): { date: string; start: string; end: string } {
  return { date: dayFormat.format(new Date(startsAt)), start: hourFormat.format(new Date(startsAt)), end: hourFormat.format(new Date(endsAt)) };
}

/** O dia no formato do campo de data (aaaa-mm-dd), em Brasília. */
export function courseDayIso(startsAt: string): string {
  return courseWhen(startsAt, startsAt).date.split("/").toReversed().join("-");
}
