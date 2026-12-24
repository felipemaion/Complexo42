// O formulário de criar tarefa, o mesmo na tela da equipe e na aba Tarefas (ADR 0019 §7). Quem pode criar e para quem, o
// banco confere (R15).
import Link from "next/link";
import { instance } from "@config/instance";
import type { Person } from "@/modules/team-work";
import { buttonClass, noticeClass, textLinkClass } from "@/modules/ui";
import { PointsField } from "../pontos/parts";
import { PersonSelect } from "./adjust-parts";
import { RequiresApprovalField } from "./dependency-parts";
import { Field, Hidden, inputClass } from "./forms";
import { KeptForm, KeptSubmit } from "./kept-form";
import type { Back } from "./place";

const text = instance.teamWork;

/** No lugar de um seletor de responsável vazio: o motivo e onde resolver. Só quem coordena chega aqui. */
export function NoMembers({ teamId }: Readonly<{ teamId: string }>) {
  return (
    <div className={noticeClass("info")}>
      <p>{text.noMembers}</p>
      <Link href={`/coordenacao/equipes/${teamId}`} className={textLinkClass()}>
        {text.noMembersLink}
      </Link>
    </div>
  );
}

export function TextFields({ title, description, due, max }: Readonly<{ title?: string; description?: string | null; due?: string; max: number }>) {
  return (
    <>
      <Field label={text.titleLabel}>
        <input name="titulo" required pattern=".*\S.*" minLength={3} maxLength={120} defaultValue={title} className={inputClass} />
      </Field>
      <Field label={text.descriptionLabel}>
        <textarea name="descricao" maxLength={max} rows={3} defaultValue={description ?? ""} className={inputClass} />
      </Field>
      <p className="text-base text-ink-muted">{text.noPersonalData}</p>
      <Field label={text.dueLabel}>
        <input type="date" name="prazo" required defaultValue={due} className={inputClass} />
      </Field>
    </>
  );
}

/** `canRun`: quem conduz escolhe o responsável e os pontos; o membro só cria para si (`me`). */
export function CreateTaskForm({ missionId, people, canRun, me, back, children }: Readonly<{ missionId: string; people: readonly Person[]; canRun: boolean; me: string; back: Back; children?: React.ReactNode }>) {
  return (
    <KeptForm errors={text.errors} className="flex flex-col gap-3 pt-3">
      {children}
      <Hidden action="create_task" target={missionId} back={back} />
      <TextFields max={500} />
      {canRun ? <PersonSelect people={people} label={text.assigneeLabel} empty={text.choose} required /> : <input type="hidden" name="pessoa" value={me} />}
      <RequiresApprovalField id={`aprovacao-${missionId}`} />
      {canRun && <PointsField id={`pontos-${missionId}`} value={0} hint={text.pointsHint} />}
      <KeptSubmit className={buttonClass("primary", "md")} pendingLabel={instance.activities.saving}>
        {text.createTask}
      </KeptSubmit>
    </KeptForm>
  );
}
