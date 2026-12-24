// Cursos da casa em "Minha casa" (#740, ADR 0026): os obrigatórios da própria casa, os abertos de outras casas
// (optativos) e, para o líder, criar e editar. O conteúdo fica fora do app: aqui só o link, o local e o horário.
import Link from "next/link";
import { instance } from "@config/instance";
import {
  courseCanMark,
  courseDayIso,
  courseFormats,
  courseLinkState,
  courseWhen,
  coursesToDo,
  readActivityBadges,
  readActivityTargets,
  readMyAttendance,
  splitCourses,
  type ActivityTarget,
  type Course,
} from "@/modules/activities";
import type { HouseClient } from "@/modules/houses";
import { buttonClass, cardClass, noticeClass, SubmitButton, textLinkClass } from "@/modules/ui";
import { activityPath } from "@/server/auth/routes";
import { PointsField, Worth } from "../pontos/parts";
import { dateBr, Field, inputClass } from "../tarefas/forms";
import { courseAction } from "./course-actions";

const text = instance.courses;
const houseName = (key: string | null): string => instance.houses.find((h) => h.id === key)?.name ?? "";

/** Atalho do celular, no alto de Minha casa: leva a `#cursos` e diz quantos obrigatórios faltam. */
export function CoursesShortcut({ courses }: Readonly<{ courses: readonly Course[] }>) {
  const count = coursesToDo(courses);
  return (
    <a href="#cursos" className={`${buttonClass("secondary", "md")} sm:hidden`} data-testid="courses-shortcut">
      {count > 0 ? text.shortcut.replace("{count}", String(count)) : text.shortcutNone}
    </a>
  );
}

export async function HouseCourses({ client, courses, ok, error }: Readonly<{ client: HouseClient; courses: Course[] | null; ok?: string; error?: string }>) {
  const targets = await readActivityTargets(client);
  const attendance = await readMyAttendance(client);
  // O líder cria só para a própria casa, na unidade do papel (a mesma lista que o banco confere).
  const houseTargets = (targets ?? []).filter((t) => t.house !== null);
  const badges = houseTargets.length > 0 ? await readActivityBadges(client) : [];
  const { required, optional } = splitCourses(courses ?? []);
  const now = new Date();

  return (
    <section id="cursos" aria-labelledby="cursos-titulo" className={`${cardClass()} min-w-0`} data-testid="house-courses">
      <h2 id="cursos-titulo" className="text-2xl font-bold">
        {text.title}
      </h2>
      <CourseOutcome ok={ok} error={error} />
      {courses === null && (
        <p role="alert" className={noticeClass("error")}>
          {text.loadError}
        </p>
      )}
      <h3 className="text-xl font-bold">{text.houseTitle}</h3>
      {required.length === 0 ? (
        <p className="text-base text-ink-muted">{text.houseEmpty}</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {required.map((course) => (
            <CourseCard key={course.id} course={course} now={now} present={attendance.get(course.id)} />
          ))}
        </ul>
      )}
      {optional.length > 0 && (
        <>
          <h3 className="text-xl font-bold">{text.othersTitle}</h3>
          <p className="text-base text-ink-muted">{text.othersHint}</p>
          <ul className="flex flex-col gap-4">
            {optional.map((course) => (
              <CourseCard key={course.id} course={course} now={now} present={attendance.get(course.id)} />
            ))}
          </ul>
        </>
      )}
      {houseTargets.length > 0 && (
        <details className="min-w-0 border-t border-line pt-4" data-testid="new-course">
          <summary className={`${buttonClass("primary", "md")} cursor-pointer list-none sm:w-auto`}>{text.newCourse}</summary>
          <CourseForm targets={houseTargets} badges={badges} />
        </details>
      )}
    </section>
  );
}

function CourseCard({ course, now, present }: Readonly<{ course: Course; now: Date; present?: boolean }>) {
  const when = course.startsAt && course.endsAt ? courseWhen(course.startsAt, course.endsAt) : null;
  const link = courseLinkState(course, now);
  const canMark = present !== false && (courseCanMark(course, now));
  return (
    <li id={`curso-${course.id}`} className="flex min-w-0 scroll-mt-6 flex-col gap-2 rounded-control border-2 border-line p-4" data-testid="course-card">
      <p className="flex flex-wrap gap-2 text-base font-semibold">
        <span className="rounded-control border-2 border-line bg-soft px-2">{text.formats[course.format]}</span>
        <span className={`rounded-control border-2 px-2 ${course.required ? "border-primary-ink" : "border-line"}`}>
          {course.required ? text.required : text.optional}
        </span>
        {!course.required && <span className="px-1">{text.fromHouse.replace("{house}", houseName(course.house))}</span>}
      </p>
      <h4 className="text-lg font-bold break-words">{course.title}</h4>
      <Worth points={course.points} badge={course.badgeName} />
      {when && <p className="text-base">{text.when.replace("{date}", when.date).replace("{start}", when.start).replace("{end}", when.end)}</p>}
      {course.place && <p className="text-base break-words">{text.place.replace("{place}", course.place)}</p>}
      {course.description && <p className="text-base break-words whitespace-pre-line">{course.description}</p>}
      <p className="text-base text-ink-muted">
        {course.status === "open" ? text.responses[course.response ?? "todo"] : text.statuses[course.status]}
        {/* O prazo só interessa a quem ainda vai marcar. */}
        {course.status === "open" && (course.response === null || course.response === "doing") && ` · ${text.dueOn.replace("{date}", dateBr(course.dueOn))}`}
      </p>
      {present !== undefined && (
        <p className="text-base font-semibold" data-testid="my-attendance">
          {present ? text.attendance.minePresent : text.attendance.mineAbsent}
        </p>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        {link === "open" && course.url && (
          <a
            href={course.url}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonClass("secondary", "md")}
            aria-label={`${course.format === "video" ? text.openVideo : text.joinOnline}: ${course.title} (${text.newTab})`}
          >
            {course.format === "video" ? text.openVideo : text.joinOnline}
          </a>
        )}
        {link === "soon" && <p className="text-base">{text.linkSoon}</p>}
        {link === "ended" && <p className="text-base text-ink-muted">{text.linkEnded}</p>}
        {course.canEdit && course.format === "online" && <p className="basis-full text-base text-ink-muted">{text.editorLinkHint}</p>}
        {canMark && (
          <form action={courseAction}>
            <input type="hidden" name="acao" value="course_done" />
            <input type="hidden" name="curso" value={course.id} />
            <input type="hidden" name="estado" value={course.response ?? "todo"} />
            <SubmitButton className={buttonClass("primary", "md")} pendingLabel={instance.activities.saving} name={`${text.markDone}: ${course.title}`}>
              {text.markDone}
            </SubmitButton>
          </form>
        )}
      </div>
      {course.canEdit && (
        <div className="flex min-w-0 flex-col gap-3 border-t border-line pt-3">
          <Link href={activityPath(course.id)} className={`${textLinkClass()} inline-flex min-h-11 items-center self-start`}>
            {text.seeDone}
          </Link>
          {/* Presença (#741): só no presencial e depois do início; o banco confere. */}
          {course.format === "in_person" && course.startsAt && now.getTime() >= Date.parse(course.startsAt) && (
            <Link href={`/casa/presenca/${course.id}`} className={`${textLinkClass()} inline-flex min-h-11 items-center self-start`}>
              {text.attendance.open}
              <span className="sr-only">: {course.title}</span>
            </Link>
          )}
          {course.status === "open" && (
            <details className="min-w-0">
              <summary className={`${buttonClass("secondary", "md")} cursor-pointer list-none sm:w-auto`}>
                {text.edit}
                <span className="sr-only">: {course.title}</span>
              </summary>
              <CourseForm course={course} />
            </details>
          )}
        </div>
      )}
    </li>
  );
}

/** Criar (com o alvo do papel) ou editar. Sem JavaScript: os campos do tipo que não foi escolhido são ignorados. */
function CourseForm({ targets, course, badges = [] }: Readonly<{ targets?: ActivityTarget[]; course?: Course; badges?: readonly { id: string; name: string }[] }>) {
  const form = text.form;
  const when = course?.startsAt && course.endsAt ? courseWhen(course.startsAt, course.endsAt) : null;
  const prefix = course ? `curso-${course.id}` : "curso-novo";
  const [only] = targets ?? [];
  return (
    <form action={courseAction} className="group/curso flex min-w-0 flex-col gap-4 pt-4" data-testid="course-form">
      <input type="hidden" name="acao" value={course ? "course_update" : "course_create"} />
      {course && <input type="hidden" name="curso" value={course.id} />}
      {targets && targets.length === 1 && only && <input type="hidden" name="alvo" value={`${only.unitId}|${only.house}`} />}
      {targets && targets.length > 1 && (
        <Field label={instance.activities.targetLabel}>
          <select name="alvo" required className={inputClass}>
            {targets.map((t) => (
              <option key={`${t.unitId}|${t.house}`} value={`${t.unitId}|${t.house}`}>
                {instance.activities.targetHouse.replace("{house}", houseName(t.house)).replace("{unit}", t.unitName)}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label={form.titleLabel}>
        <input name="titulo" required minLength={3} maxLength={120} defaultValue={course?.title} className={inputClass} />
      </Field>
      <Field label={form.descriptionLabel}>
        <textarea name="descricao" maxLength={500} rows={3} defaultValue={course?.description ?? ""} className={inputClass} />
      </Field>
      <p className="text-base text-ink-muted">{form.noPersonalData}</p>
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="text-base font-semibold">{form.formatLegend}</legend>
        {courseFormats.map((format) => (
          <label key={format} className="flex min-h-11 items-center gap-3 text-base">
            <input type="radio" name="tipo" value={format} required defaultChecked={(course?.format ?? "video") === format} className="size-6 accent-primary" />
            {text.formats[format]}
          </label>
        ))}
      </fieldset>
      {/* Só os campos do tipo escolhido, por CSS (sem JavaScript; o "_" do valor vai escapado, senão o Tailwind o troca por
          espaço e descarta o seletor): o link some no presencial, o local fora dele e o
          horário no vídeo. O servidor ignora o que não é do tipo. */}
      <div className="flex min-w-0 flex-col gap-2 group-has-[[value=in\_person]:checked]/curso:hidden">
      <Field label={form.linkLabel}>
        <input name="link" type="url" inputMode="url" maxLength={300} placeholder="https://" defaultValue={course?.url ?? ""} aria-describedby={`${prefix}-link`} className={inputClass} />
      </Field>
      <ul id={`${prefix}-link`} className="list-disc pl-6 text-base text-ink-muted">
        <li>{form.linkHints.video}</li>
        <li>{form.linkHints.online}</li>
      </ul>
      </div>
      <div className="hidden min-w-0 flex-col gap-2 group-has-[[value=in\_person]:checked]/curso:flex">
      <Field label={form.placeLabel}>
        <input name="local" maxLength={120} defaultValue={course?.place ?? ""} aria-describedby={`${prefix}-local`} className={inputClass} />
      </Field>
      <p id={`${prefix}-local`} className="text-base text-ink-muted">
        {form.placeHint}
      </p>
      </div>
      <div className="flex min-w-0 flex-col gap-2 group-has-[[value=video]:checked]/curso:hidden">
      <div className="grid min-w-0 gap-3 sm:grid-cols-3">
        <Field label={form.dayLabel}>
          <input name="dia" type="date" defaultValue={course?.startsAt ? courseDayIso(course.startsAt) : ""} className={inputClass} />
        </Field>
        <Field label={form.startLabel}>
          <input name="inicio" type="time" defaultValue={when?.start ?? ""} className={inputClass} />
        </Field>
        <Field label={form.endLabel}>
          <input name="fim" type="time" defaultValue={when?.end ?? ""} className={inputClass} />
        </Field>
      </div>
      <p className="text-base text-ink-muted">{form.timeHint}</p>
      </div>
      <Field label={form.dueLabel}>
        <input name="prazo" type="date" required defaultValue={course?.dueOn} aria-describedby={`${prefix}-prazo`} className={inputClass} />
      </Field>
      <p id={`${prefix}-prazo`} className="text-base text-ink-muted">
        {form.dueHint}
      </p>
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="text-base font-semibold">{form.audienceLegend}</legend>
        {instance.courses.audiences.map((audience) => (
          <label key={audience} className="flex min-h-11 items-center gap-3 text-base">
            <input type="radio" name="abertura" value={audience} required defaultChecked={(course?.audience ?? "house") === audience} className="size-6 accent-primary" />
            {form.audiences[audience]}
          </label>
        ))}
        <p className="text-base text-ink-muted">{form.audienceHint}</p>
      </fieldset>
      {!course || course.pointsEditable ? (
        <PointsField id={`${prefix}-pontos`} value={course?.points ?? instance.points.courseDefault} />
      ) : (
        <p className="text-base text-ink-muted">{instance.points.field.fixed}</p>
      )}
      {badges.length > 0 && (
        <div className="flex flex-col gap-1">
          <Field label={instance.activities.badgeLabel}>
            <select name="medalha" defaultValue="" aria-describedby={`${prefix}-medalha`} className={inputClass}>
              <option value="">{instance.activities.badgeNone}</option>
              {badges.map((badge) => (
                <option key={badge.id} value={badge.id}>
                  {badge.name}
                </option>
              ))}
            </select>
          </Field>
          <p id={`${prefix}-medalha`} className="text-base text-ink-muted">
            {instance.activities.badgeHint}
          </p>
        </div>
      )}
      <SubmitButton className={`${buttonClass("primary", "lg")} sm:w-auto`} pendingLabel={instance.activities.saving}>
        {course ? form.update : form.create}
      </SubmitButton>
    </form>
  );
}

const errorKeys = ["invalid", "forbidden", "failed"] as const;

/** `curso_ok` e `curso_erro` da URL só escolhem um texto fixo. */
function CourseOutcome({ ok, error }: Readonly<{ ok?: string; error?: string }>) {
  const failure = errorKeys.find((key) => key === error);
  const done = Object.entries(text.done).find(([key]) => key === ok)?.[1];
  return (
    <>
      {failure && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[failure]}
        </p>
      )}
      {done && (
        <p role="status" className={noticeClass("success")}>
          {done}
        </p>
      )}
    </>
  );
}
