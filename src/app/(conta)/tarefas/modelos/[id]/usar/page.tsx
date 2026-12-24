import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { fitTasks, missionDefaults, missionOwners, readTeamWork, readTemplate, readTemplateAnchors, taskDates, todayBr, usableTeams, type TemplateDetail } from "@/modules/team-work";
import { isUuid, readManagedTeams } from "@/modules/teams";
import { templatePath, templateUsePath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { buttonClass, cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { KeptForm, KeptSubmit } from "../../../kept-form";
import { dateBr, Field, inputClass, Outcome } from "../../../forms";
import { keptUseTemplateAction, useTemplateAction } from "../../actions";
import { daysLabel } from "../../template-parts";
import { DueField } from "./due-field";

const text = instance.teamWork;
const t = text.templates;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const metadata: Metadata = { title: t.useTitle };

type Props = Readonly<{
  params: Promise<{ id: string }>;
  searchParams: Promise<{ equipe?: string; inicio?: string; prazo?: string; ajustar?: string; erro?: string }>;
}>;

// Fatia 12: o modelo vira missão em duas etapas, sem JavaScript. A primeira escolhe a equipe e o período (GET); a
// segunda já mostra as datas de cada tarefa pelo "dia +N", no prazo da missão, e quem faz. O banco confere tudo de novo.
export default async function UseTemplatePage({ params, searchParams }: Props) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!client || !isUuid(id)) notFound();
  const [template, anchors, managed] = await Promise.all([readTemplate(client, user.id, id), readTemplateAnchors(client, user.id), readManagedTeams(client, user.id)]);
  if (!template) notFound();
  const teams = usableTeams(template.anchor.path, managed.teams, anchors);
  const defaults = missionDefaults(todayBr(), template.tasks);
  const start = query.inicio && DATE.test(query.inicio) ? query.inicio : defaults.start;
  const due = query.prazo && DATE.test(query.prazo) ? query.prazo : defaults.due;
  const chosen = teams.find((team) => team.id === query.equipe?.toLowerCase());
  const work = chosen && start <= due ? await readTeamWork(client, chosen.id, user.id, managed.teams.some((m) => m.id === chosen.id), decryptField) : null;
  let body: React.ReactNode;
  if (template.archived) body = <p className={noticeClass("info")}>{t.useArchived}</p>;
  else if (teams.length === 0) body = <p className={noticeClass("info")}>{t.noTeam.replace("{unit}", () => template.anchor.name)}</p>;
  else if (work && chosen) {
    const owners = missionOwners(work.people, user.id, work.canRun, text.meCoordinator);
    body = <TasksStep template={template} team={chosen} start={start} due={due} owners={owners} members={work.people.filter((p) => p.isMember)} adjust={query.ajustar === "1"} />;
  } else body = <TeamStep templateId={template.id} teams={teams} team={query.equipe} start={start} due={due} />;
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold break-words">{t.useTitle}</h1>
      <p className="text-lg break-words">{t.useIntro.replace("{title}", () => template.title)}</p>
      <Outcome error={query.erro} />
      {body}
      <Link href={templatePath(template.id)} className={`${textLinkClass()} self-center`}>
        {t.backToTemplate}
      </Link>
    </PageShell>
  );
}

type Team = { id: string; name: string; parentName: string | null };

function TeamStep({ templateId, teams, team, start, due }: Readonly<{ templateId: string; teams: Team[]; team?: string; start: string; due: string }>) {
  const only = teams.length === 1 ? teams[0]?.id : undefined;
  return (
    <form method="get" action={templateUsePath(templateId)} aria-labelledby="passo-equipe" className={`${cardClass()} flex min-w-0 flex-col gap-4`} data-testid="use-team-step">
      <h2 id="passo-equipe" className="text-xl font-bold">
        {t.useStepTeam}
      </h2>
      <Field label={t.teamLabel}>
        <select name="equipe" required defaultValue={only ?? team ?? ""} className={inputClass}>
          {!only && <option value="">{text.choose}</option>}
          {teams.map((option) => (
            <option key={option.id} value={option.id}>
              {option.parentName ? `${option.name} · ${option.parentName}` : option.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t.missionStart}>
        <input type="date" name="inicio" required defaultValue={start} className={inputClass} />
      </Field>
      <Field label={t.missionDue}>
        <input type="date" name="prazo" required defaultValue={due} className={inputClass} />
      </Field>
      <button type="submit" className={buttonClass("primary", "md")}>
        {t.next}
      </button>
    </form>
  );
}

type Person = { id: string; name: string | null };

function PeopleSelect({ name, people, empty, required = false }: Readonly<{ name: string; people: Person[]; empty: string; required?: boolean }>) {
  return (
    <select name={name} required={required} defaultValue="" className={inputClass}>
      <option value="">{empty}</option>
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name ?? text.unnamed}
        </option>
      ))}
    </select>
  );
}

function TasksStep({ template, team, start, due, owners, members, adjust }: Readonly<{ template: TemplateDetail; team: Team; start: string; due: string; owners: Person[]; members: Person[]; adjust: boolean }>) {
  const fitted = fitTasks(start, due, template.tasks);
  const shown = adjust && fitted ? fitted : template.tasks;
  const here = new URLSearchParams({ equipe: team.id, inicio: start, prazo: due });
  const change = `${templateUsePath(template.id)}?${new URLSearchParams({ inicio: start, prazo: due }).toString()}`;
  return (
    <div className="min-w-0" data-testid="use-tasks-step">
      <KeptForm key={String(adjust)} errors={text.errors} label={t.useStepTasks} className={`${cardClass()} flex min-w-0 flex-col gap-4`} action={useTemplateAction} keptAction={keptUseTemplateAction}>
        <h2 className="text-xl font-bold">{t.useStepTasks}</h2>
        <p className="text-base break-words">
          {t.chosen.replace("{team}", () => team.name).replace("{start}", dateBr(start)).replace("{due}", dateBr(due))}{" "}
          <Link href={change} className={textLinkClass()}>
            {t.change}
          </Link>
        </p>
        {fitted && (
          <div className={noticeClass("info")}>
            <p>{adjust ? t.fitted : t.doesNotFit}</p>
            {!adjust && <p className="text-base">{t.fitWarning}</p>}
            <Link href={`${templateUsePath(template.id)}?${here.toString()}${adjust ? "" : "&ajustar=1"}`} className={textLinkClass()}>
              {adjust ? t.unfit : t.fit}
            </Link>
          </div>
        )}
        <input type="hidden" name="modelo" value={template.id} />
        <input type="hidden" name="equipe" value={team.id} />
        <input type="hidden" name="inicio" value={start} />
        <input type="hidden" name="prazo" value={due} />
        <Field label={text.titleLabel}>
          <input name="titulo" required pattern=".*\S.*" minLength={3} maxLength={120} defaultValue={template.title} className={inputClass} />
        </Field>
        <Field label={text.descriptionLabel}>
          <textarea name="descricao" maxLength={1000} rows={3} defaultValue={template.description ?? ""} className={inputClass} />
        </Field>
        <p className="text-base text-ink-muted">{text.noPersonalData}</p>
        <Field label={text.ownerLabel}>
          <PeopleSelect name="pessoa" people={owners} empty={text.choose} required />
        </Field>
        <p className="text-base text-ink-muted">
          {t.datesHint} {t.dateFormat}
        </p>
        {shown.map((task, index) => {
          const dates = taskDates(start, due, task.startOffset, task.dueOffset);
          return (
            <fieldset key={task.id} className="flex min-w-0 flex-col gap-3 border-t border-line pt-3" data-testid="use-task">
              <legend className="text-lg font-bold break-words">{task.title}</legend>
              <input type="hidden" name="tarefa" value={task.id} />
              <p className="text-base text-ink-muted">{t.fromTemplate.replace("{days}", daysLabel(template.tasks[index] ?? task))}</p>
              <Field label={text.assigneeLabel}>
                <PeopleSelect name={`responsavel:${task.id}`} people={members} empty={t.toRedistribute} />
              </Field>
              <div className="flex min-w-0 flex-wrap gap-3">
                <Field label={text.startLabel}>
                  <input type="date" name={`inicio:${task.id}`} defaultValue={dates.start ?? ""} className={inputClass} />
                </Field>
                <DueField name={`prazo:${task.id}`} label={text.dueLabel} defaultValue={dates.due} missionDue={due} notice={text.lateForMission} className={inputClass} />
              </div>
            </fieldset>
          );
        })}
        <KeptSubmit className={buttonClass("primary", "md")} pendingLabel={instance.activities.saving}>
          {t.createMission}
        </KeptSubmit>
      </KeptForm>
    </div>
  );
}
