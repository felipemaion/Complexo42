"use client";
// O prazo de uma tarefa na nova missão a partir de modelo (fatia 12). Passar do prazo da missão não é bloqueado (regra do
// `create_team_task`): o aviso aparece já no formulário, com o mesmo texto e a mesma conta da equipe (`dueAfterMission`).
import { useState } from "react";
import { dueAfterMission } from "@/modules/team-work/domain/my-tasks";
import { noticeClass } from "@/modules/ui";

type Props = Readonly<{ name: string; label: string; defaultValue: string; missionDue: string; notice: string; className: string }>;

export function DueField({ name, label, defaultValue, missionDue, notice, className }: Props) {
  const [value, setValue] = useState(defaultValue);
  const late = value !== "" && dueAfterMission(value, missionDue);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label className="flex min-w-0 flex-col gap-1 text-base font-semibold">
        {label}
        <input type="date" name={name} required value={value} onChange={(event) => setValue(event.target.value)} className={className} />
      </label>
      <p role="status" className={late ? noticeClass("info") : "sr-only"}>
        {late ? notice : ""}
      </p>
    </div>
  );
}
