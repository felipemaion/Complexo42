// Os ajustes de uma tarefa (ADR 0019 §7, ADR 0024 §2), os mesmos na tela da equipe e no painel da aba Tarefas. Cada um é um
// formulário próprio e funciona sem JavaScript; quem pode, o banco confere (R15).
import { instance } from "@config/instance";
import type { TeamTask } from "@/modules/team-work";
import { buttonClass } from "@/modules/ui";
import { workAction } from "./actions";
import { Field, Hidden, inputClass } from "./forms";
import type { Back } from "./place";

const text = instance.teamWork;

export function PersonSelect({ people, label, empty, required = false }: Readonly<{ people: readonly { id: string; name: string | null }[]; label: string; empty: string; required?: boolean }>) {
  return (
    <Field label={label}>
      <select name="pessoa" required={required} defaultValue="" className={inputClass}>
        <option value="">{empty}</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name ?? text.unnamed}
          </option>
        ))}
      </select>
    </Field>
  );
}

type Props = Readonly<{ task: TeamTask; back: Back }>;

export function ReassignForm({ task, back, members }: Props & Readonly<{ members: readonly { id: string; name: string | null }[] }>) {
  return (
    <form action={workAction} className="flex flex-col gap-3">
      <Hidden action="reassign" target={task.id} back={back} />
      <PersonSelect people={members} label={text.assigneeLabel} empty={text.choose} required />
      <button type="submit" className={buttonClass("secondary", "md")}>
        {text.reassign}
      </button>
    </form>
  );
}

export function DueForm({ task, back }: Props) {
  return (
    <form action={workAction} className="flex flex-col gap-3">
      <Hidden action="due" target={task.id} back={back} />
      <Field label={text.dueLabel}>
        <input type="date" name="prazo" required defaultValue={task.dueOn} className={inputClass} />
      </Field>
      <button type="submit" className={buttonClass("secondary", "md")}>
        {text.changeDue}
      </button>
    </form>
  );
}

/** "Começa em" (P3, ADR 0024 §2): vazio, o cronograma calcula; o banco recusa início depois do prazo. */
export function StartForm({ task, back }: Props) {
  return (
    <form action={workAction} className="flex flex-col gap-3">
      <Hidden action="inicio" target={task.id} back={back} />
      <Field label={text.startLabel}>
        <input type="date" name="inicio" defaultValue={task.startsOn ?? ""} max={task.dueOn} aria-describedby={`inicio-${task.id}`} className={inputClass} />
      </Field>
      <p id={`inicio-${task.id}`} className="text-base text-ink-muted">
        {text.startHint}
      </p>
      <button type="submit" className={buttonClass("secondary", "md")} aria-label={`${text.saveStart}: ${task.title}`}>
        {text.saveStart}
      </button>
    </form>
  );
}
