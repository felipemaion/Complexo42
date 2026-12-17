import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { canArchiveTemplate, holdsAnchor, offeredSpheres, readTemplate, readTemplateAnchors, waitingOn, type TemplateDetail, type TemplateTask } from "@/modules/team-work";
import { isUuid } from "@/modules/teams";
import { TEMPLATES_PATH, templateUsePath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, PageShell, textLinkClass } from "@/modules/ui";
import { KeptForm, KeptSubmit } from "../../kept-form";
import { Field, inputClass, Outcome } from "../../forms";
import { keptTemplateAction, templateAction } from "../actions";
import { daysLabel, TemplateButton, TemplateHidden, TemplateTaskFields, whoCanUse } from "../template-parts";

const text = instance.teamWork;
const t = text.templates;

export const metadata: Metadata = { title: t.title };

const disclosure = `${buttonClass("secondary", "md")} w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden`;

/** Formulário do editor que guarda o que foi digitado quando o banco recusa (#671). */
function EditorForm({ children, className = "flex flex-col gap-3" }: Readonly<{ children: React.ReactNode; className?: string }>) {
  return (
    <KeptForm action={templateAction} keptAction={keptTemplateAction} errors={text.errors} className={className}>
      {children}
    </KeptForm>
  );
}

function TaskCard({ task, template, editable }: Readonly<{ task: TemplateTask; template: TemplateDetail; editable: boolean }>) {
  const titles = new Map(template.tasks.map((other) => [other.id, other.title]));
  const after = task.after.map((id) => titles.get(id)).filter((title): title is string => Boolean(title));
  const linkable = template.tasks.filter((other) => other.id !== task.id && !task.after.includes(other.id));
  // Quem espera esta tarefa deixa de esperar se ela sair: o aviso vem antes do botão.
  const waiting = waitingOn(template.tasks, task.id);
  return (
    <li className={`${cardClass()} flex min-w-0 flex-col gap-2`} data-testid="template-task">
      <h3 className="text-lg font-bold break-words">{task.title}</h3>
      <p className="text-base text-ink-muted">{daysLabel(task)}</p>
      {task.requiresApproval && <p className="text-base font-semibold">{text.requiresApprovalMark}</p>}
      {task.description && <p className="text-base break-words whitespace-pre-line">{task.description}</p>}
      {after.length > 0 && <p className="text-base break-words">{t.after.replace("{titles}", () => after.join(", "))}</p>}
      {task.items.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          <h4 className="text-base font-semibold">{text.itemsTitle}</h4>
          <ul className="flex list-disc flex-col gap-1 pl-6">
            {task.items.map((item) => (
              <li key={item.id} className="text-base break-words">
                {item.title}
              </li>
            ))}
          </ul>
        </div>
      )}
      {editable && (
        <details className="min-w-0" data-testid="adjust-template-task">
          <summary className="cursor-pointer py-2 text-base font-semibold">
            {text.adjustTitle}
            <span className="sr-only">{`: ${task.title}`}</span>
          </summary>
          <div className="flex min-w-0 flex-col gap-4 pt-2">
            <EditorForm>
              <TemplateHidden action="tpl_task_update" target={task.id} template={template.id} />
              <TemplateTaskFields id={`tarefa-${task.id}`} task={task} />
              <KeptSubmit className={buttonClass("secondary", "md")} pendingLabel={instance.activities.saving}>
                {t.saveTask}
              </KeptSubmit>
            </EditorForm>
            {after.length > 0 && (
              <ul className="flex min-w-0 flex-col gap-2">
                {task.after.map((id) => (
                  <li key={id} className="flex min-w-0 flex-wrap items-center gap-3">
                    <span className="text-base break-words">{titles.get(id)}</span>
                    <TemplateButton action="tpl_unlink" target={task.id} template={template.id} label={text.unlink} about={`${task.title} → ${titles.get(id) ?? ""}`}>
                      <input type="hidden" name="anterior" value={id} />
                    </TemplateButton>
                  </li>
                ))}
              </ul>
            )}
            {linkable.length > 0 && (
              <EditorForm className="flex min-w-0 flex-wrap items-end gap-3">
                <TemplateHidden action="tpl_link" target={task.id} template={template.id} />
                <div className="min-w-0 flex-1">
                  <Field label={text.linkLabel}>
                    <select name="anterior" required className={inputClass}>
                      {linkable.map((other) => (
                        <option key={other.id} value={other.id}>
                          {other.title}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <KeptSubmit className={buttonClass("secondary", "md")} pendingLabel={instance.activities.saving}>
                  {text.link}
                </KeptSubmit>
              </EditorForm>
            )}
            <div className="flex min-w-0 flex-col gap-2">
              <h4 className="text-base font-semibold">{text.itemsTitle}</h4>
              {task.items.map((item) => (
                <div key={item.id} className="flex min-w-0 flex-wrap items-center gap-3">
                  <span className="text-base break-words">{item.title}</span>
                  <TemplateButton action="tpl_item_remove" target={item.id} template={template.id} label={text.removeItem} about={item.title} />
                </div>
              ))}
              {task.items.length < 20 ? (
                <EditorForm className="flex min-w-0 flex-wrap items-end gap-3">
                  <TemplateHidden action="tpl_item_add" target={task.id} template={template.id} />
                  <div className="min-w-0 flex-1">
                    <Field label={text.newItemLabel}>
                      <input name="subitem" required pattern=".*\S.*" maxLength={120} className={inputClass} />
                    </Field>
                  </div>
                  <KeptSubmit className={buttonClass("secondary", "md")} pendingLabel={instance.activities.saving}>
                    {text.addItem}
                  </KeptSubmit>
                </EditorForm>
              ) : (
                <p className="text-base text-ink-muted">{text.itemsFull}</p>
              )}
            </div>
            {waiting.length > 0 && (
              <p className="text-base break-words text-ink-muted">{(waiting.length === 1 ? t.waitedByOne : t.waitedByMany).replace("{titles}", () => waiting.join(", "))}</p>
            )}
            <TemplateButton action="tpl_task_remove" target={task.id} template={template.id} label={t.removeTask} about={task.title} />
          </div>
        </details>
      )}
    </li>
  );
}

// Editor do modelo (ADR 0025): o dono, enquanto tem poder na âncora, muda título, esferas, tarefas, "depois de" e
// subitens. Os outros só veem. Arquiva o dono ou um gestor acima, se o modelo é compartilhado.
export default async function TemplatePage({ params, searchParams }: Readonly<{ params: Promise<{ id: string }>; searchParams: Promise<{ erro?: string; ok?: string }> }>) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!isUuid(id)) notFound();
  const [template, anchors] = await Promise.all([readTemplate(client, user.id, id.toLowerCase()), readTemplateAnchors(client, user.id)]);
  if (!template) notFound();
  const power = holdsAnchor(template.anchor, anchors);
  const editable = template.mine && power.holds && !template.archived;
  const archivable = !template.archived && canArchiveTemplate(template, anchors);
  const unit = template.anchor.name;
  return (
    <PageShell width="form">
      <Link href={TEMPLATES_PATH} className={`${textLinkClass()} w-fit`}>
        <span aria-hidden="true">← </span>
        {t.back}
      </Link>
      <h1 className="text-3xl font-bold break-words sm:text-4xl">{template.title}</h1>
      <p className="text-base text-ink-muted">
        {t.anchorOf.replace("{unit}", () => unit)}
        {template.archived && ` · ${t.archived}`}
      </p>
      <Outcome ok={query.ok} error={query.erro} />
      {template.description && <p className="text-lg break-words whitespace-pre-line">{template.description}</p>}
      <p className="text-base break-words">
        {t.whoTitle}: {whoCanUse(template.spheres)}
      </p>
      {!editable && !template.archived && <p className="text-base text-ink-muted">{t.readOnly.replace("{unit}", () => unit)}</p>}
      {!template.archived && (
        <Link href={templateUsePath(template.id)} className={`${buttonClass("primary", "md")} w-fit`} data-testid="use-template">
          {t.use}
        </Link>
      )}
      {editable && (
        <details className="min-w-0" data-testid="template-data">
          <summary className={disclosure}>{t.dataTitle}</summary>
          <div className="pt-3">
            <EditorForm>
              <TemplateHidden action="tpl_update" target={template.id} template={template.id} />
              <Field label={text.titleLabel}>
                <input name="titulo" required pattern=".*\S.*" minLength={3} maxLength={120} defaultValue={template.title} className={inputClass} />
              </Field>
              <Field label={text.descriptionLabel}>
                <textarea name="descricao" maxLength={1000} rows={3} defaultValue={template.description ?? ""} className={inputClass} />
              </Field>
              <p className="text-base text-ink-muted">{text.noPersonalData}</p>
              <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby="quem-dica">
                <legend className="text-base font-semibold">{t.whoTitle}</legend>
                <p id="quem-dica" className="text-base text-ink-muted">
                  {t.whoHint.replace("{unit}", () => unit)}
                </p>
                {offeredSpheres(template.anchor.key, power.coordinates).some((s) => s === "team_lead" || s === "team") && <p className="text-base text-ink-muted">{t.spheresHint}</p>}
                {offeredSpheres(template.anchor.key, power.coordinates).map((sphere) => (
                  <label key={sphere} className="flex min-w-0 items-start gap-2 text-base">
                    <input type="checkbox" name="esfera" value={sphere} defaultChecked={template.spheres.includes(sphere)} className="mt-1 size-5 shrink-0" />
                    {t.spheres[sphere]}
                  </label>
                ))}
              </fieldset>
              <KeptSubmit className={buttonClass("primary", "md")} pendingLabel={instance.activities.saving}>
                {t.save}
              </KeptSubmit>
            </EditorForm>
          </div>
        </details>
      )}
      <section aria-labelledby="tarefas-do-modelo" className="flex min-w-0 flex-col gap-3">
        <h2 id="tarefas-do-modelo" className="text-xl font-bold">
          {t.tasksTitle}
        </h2>
        {template.tasks.length === 0 ? (
          <p className="text-base text-ink-muted">{t.tasksEmpty}</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {template.tasks.map((task) => (
              <TaskCard key={task.id} task={task} template={template} editable={editable} />
            ))}
          </ol>
        )}
        {editable && (
          <details className="group min-w-0" data-testid="new-template-task" open={template.tasks.length === 0}>
            <summary className={disclosure}>
              <span aria-hidden="true">+ </span>
              {t.newTask}
            </summary>
            <div className="pt-3">
              {/* A chave muda quando nasce uma tarefa: o formulário volta vazio. */}
              <EditorForm key={template.tasks.length}>
                <TemplateHidden action="tpl_task_add" target={template.id} template={template.id} />
                <TemplateTaskFields id="nova-tarefa" />
                <KeptSubmit className={buttonClass("primary", "md")} pendingLabel={instance.activities.saving}>
                  {t.addTask}
                </KeptSubmit>
              </EditorForm>
            </div>
          </details>
        )}
      </section>
      {archivable && (
        <details className="min-w-0" data-testid="archive-template">
          <summary className="cursor-pointer py-2 text-base font-semibold">{t.archiveTitle}</summary>
          <div className="flex min-w-0 flex-col gap-3 pt-2">
            <p className="text-base">{t.archiveHint}</p>
            <TemplateButton action="tpl_archive" target={template.id} template={template.id} label={t.archive} about={template.title} />
          </div>
        </details>
      )}
    </PageShell>
  );
}
