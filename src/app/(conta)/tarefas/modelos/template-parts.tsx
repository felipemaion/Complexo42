// Peças das telas de modelos de missão (ADR 0025): campos da tarefa do modelo, o "dia +N" em palavras e os botões que
// chamam `templateAction`. Sem JavaScript no navegador.
import { instance } from "@config/instance";
import { summarizeSpheres, type TemplateSphere, type TemplateTask } from "@/modules/team-work";
import { buttonClass, SubmitButton } from "@/modules/ui";
import { RequiresApprovalField } from "../dependency-parts";
import { Field, inputClass } from "../forms";
import { templateAction } from "./actions";

const text = instance.teamWork;
const t = text.templates;

/** Quem pode usar, em palavras: "Só eu" ou as esferas marcadas. */
export const whoCanUse = (spheres: readonly TemplateSphere[]) => (spheres.length === 0 ? t.onlyMe : spheres.map((s) => t.spheres[s]).join(", "));

/** No cartão: "Só eu", uma ou duas esferas, ou "Estadual, Regional e +3". A lista completa fica no editor. */
export function whoCanUseShort(spheres: readonly TemplateSphere[]): string {
  if (spheres.length === 0) return t.onlyMe;
  const { shown, more } = summarizeSpheres(spheres);
  const names = shown.map((s) => t.spheresShort[s]);
  if (more > 0) return t.moreSpheres.replace("{list}", () => names.join(", ")).replace("{count}", String(more));
  const [first = "", second] = names;
  return second === undefined ? first : t.andJoin.replace("{first}", () => first).replace("{second}", () => second);
}

/** O "dia +N" da tarefa em palavras; sem prazo relativo, o da missão. */
export function daysLabel(task: Pick<TemplateTask, "startOffset" | "dueOffset">): string {
  const start = String(task.startOffset);
  const due = String(task.dueOffset);
  if (task.startOffset !== null && task.dueOffset !== null) return t.days.replace("{start}", start).replace("{due}", due);
  if (task.dueOffset !== null) return t.dueDayOnly.replace("{due}", due);
  if (task.startOffset !== null) return t.startDayOnly.replace("{start}", start);
  return t.missionDue;
}

/** Os campos escondidos de todo formulário do editor: a ação, o alvo e o modelo para onde voltar. */
export function TemplateHidden({ action, target, template }: Readonly<{ action: string; target: string; template: string }>) {
  return (
    <>
      <input type="hidden" name="acao" value={action} />
      <input type="hidden" name="alvo" value={target} />
      <input type="hidden" name="modelo" value={template} />
    </>
  );
}

/** Um botão que é um formulário: tirar, desligar, arquivar. `about` diz ao leitor de tela sobre o quê. */
export function TemplateButton({ action, target, template, label, about, primary, children }: Readonly<{ action: string; target: string; template: string; label: string; about: string; primary?: boolean; children?: React.ReactNode }>) {
  return (
    <form action={templateAction}>
      <TemplateHidden action={action} target={target} template={template} />
      {children}
      <SubmitButton className={buttonClass(primary ? "primary" : "secondary", "md")} pendingLabel={instance.activities.saving} name={`${label}: ${about}`}>
        {label}
      </SubmitButton>
    </form>
  );
}

/** Título, descrição, os dois "dia +N" e a marca de aprovação de uma tarefa do modelo. */
export function TemplateTaskFields({ id, task }: Readonly<{ id: string; task?: TemplateTask }>) {
  return (
    <>
      <Field label={text.titleLabel}>
        <input name="titulo" required pattern=".*\S.*" minLength={3} maxLength={120} defaultValue={task?.title} className={inputClass} />
      </Field>
      <Field label={text.descriptionLabel}>
        <textarea name="descricao" maxLength={500} rows={2} defaultValue={task?.description ?? ""} className={inputClass} />
      </Field>
      <p className="text-base text-ink-muted">{text.noPersonalData}</p>
      <div className="flex min-w-0 flex-wrap gap-3">
        <Field label={t.startDay}>
          <input type="number" name="inicio_dia" min={0} max={365} step={1} inputMode="numeric" defaultValue={task?.startOffset ?? ""} aria-describedby={`${id}-dias`} className={`${inputClass} sm:w-48`} />
        </Field>
        <Field label={t.dueDay}>
          <input type="number" name="prazo_dia" min={0} max={365} step={1} inputMode="numeric" defaultValue={task?.dueOffset ?? ""} aria-describedby={`${id}-dias`} className={`${inputClass} sm:w-48`} />
        </Field>
      </div>
      <p id={`${id}-dias`} className="text-base text-ink-muted">
        {t.daysHint}
      </p>
      <RequiresApprovalField id={`${id}-aprovacao`} checked={task?.requiresApproval} />
    </>
  );
}
