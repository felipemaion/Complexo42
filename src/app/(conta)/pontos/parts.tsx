// Peças dos pontos nas telas de atividade e curso (#32, ADR 0006): o campo de quem publica e "Vale 10 pontos e a medalha X".
import { instance } from "@config/instance";
import { pointsText } from "@/modules/points";
import { Field, inputClass } from "../tarefas/forms";

const text = instance.points;

/** Quanto a pessoa ganha ao cumprir. Sem pontos e sem medalha, nada. */
export function Worth({ points, badge = null }: Readonly<{ points: number; badge?: string | null }>) {
  if (points === 0 && !badge) return null;
  const value = pointsText(points, text.unit);
  // Função no replace: o nome da medalha pode ter "$".
  const line =
    points === 0
      ? text.worth.badge.replace("{badge}", () => badge ?? "")
      : badge
        ? text.worth.both.replace("{points}", value).replace("{badge}", () => badge)
        : text.worth.points.replace("{points}", value);
  return (
    <p className="text-base font-semibold break-words" data-testid="worth">
      {line}
    </p>
  );
}

/** O valor atual fora da lista (ela mudou depois da publicação) entra como "manter": o campo vazio não muda nada. */
export function PointsField({ id, value, hint = text.field.hint }: Readonly<{ id: string; value: number; hint?: string }>) {
  return (
    <div className="flex flex-col gap-1">
      <Field label={text.field.label}>
        <select name="pontos" defaultValue={text.options.includes(value) ? String(value) : ""} aria-describedby={id} className={inputClass}>
          {!text.options.includes(value) && <option value="">{pointsText(value, text.unit)}</option>}
          {text.options.map((option) => (
            <option key={option} value={option}>
              {option === 0 ? text.field.none : pointsText(option, text.unit)}
            </option>
          ))}
        </select>
      </Field>
      <p id={id} className="text-base text-ink-muted">
        {hint}
      </p>
    </div>
  );
}
