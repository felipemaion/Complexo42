// Motivo da denúncia: opcional, de lista fechada, sem texto livre (ADR 0023 §9).
import { instance } from "@config/instance";
import { fieldClass } from "@/modules/ui";
import { reportReasons } from "../domain/message";

export function ReasonField({ id, label }: Readonly<{ id: string; label: string }>) {
  const text = instance.messages;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-base font-semibold">
        {label}
      </label>
      <select id={id} name="motivo" defaultValue="" className={fieldClass()}>
        <option value="">{text.reasonNone}</option>
        {reportReasons.map((reason) => (
          <option key={reason} value={reason}>
            {text.reasons[reason]}
          </option>
        ))}
      </select>
    </div>
  );
}
