// A série de um membro e a mudança dela (#605, ADR 0029): num <details>, funciona sem JavaScript. Os movimentos oferecidos
// são só conforto; quem decide é `set_series` no banco (R15).
import { instance } from "@config/instance";
import { seriesMoves } from "@/modules/houses";
import { buttonClass, CloseDetailsButton, ConfirmDetails, SubmitButton, textLinkClass } from "@/modules/ui";
import { setSeriesAction } from "./actions";

const series = instance.series;
const keys = series.levels.map((l): string => l.key);
const nameOf = (key: string) => series.levels.find((l) => l.key === key)?.name ?? key;

export function SeriesForm({ house, unit, member, name, current, editable }: Readonly<{ house: string; unit: string; member: string; name: string; current: string; editable: boolean }>) {
  const moves = seriesMoves(keys, current);
  const at = keys.indexOf(current);
  const groups = [
    { label: series.text.promote, moves: moves.filter((m) => keys.indexOf(m.to) > at) },
    { label: series.text.demote, moves: moves.filter((m) => keys.indexOf(m.to) < at) },
  ].filter((group) => group.moves.length > 0);
  const field = `serie-${member}`;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-base font-semibold" data-testid="member-series">
        {series.text.member.replace("{series}", nameOf(current))}
      </p>
      {editable && groups.length > 0 && (
        <ConfirmDetails
          summaryClassName={`${textLinkClass()} inline-flex min-h-11 items-center self-start text-base`}
          label={
            <>
              {series.text.change}
              <span className="sr-only">: {name}</span>
            </>
          }
        >
          <form action={setSeriesAction} className="flex flex-col gap-3 pt-2">
            <input type="hidden" name="casa" value={house} />
            <input type="hidden" name="unidade" value={unit} />
            <input type="hidden" name="pessoa" value={member} />
            <label htmlFor={field} className="font-semibold">
              {series.text.field}
            </label>
            <select id={field} name="mudanca" required defaultValue="" className="min-h-11 rounded border border-line bg-surface px-3">
              <option value="" disabled>
                {series.text.choose}
              </option>
              {groups.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.moves.map((move) => (
                    <option key={`${move.to}|${move.reason}`} value={`${move.to}|${move.reason}`}>
                      {series.text.option.replace("{series}", nameOf(move.to)).replace("{reason}", series.reasons[move.reason])}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <div className="flex flex-col gap-3 sm:flex-row">
              <SubmitButton className={buttonClass("primary", "lg")} pendingLabel={series.text.saving}>
                {series.text.save}
              </SubmitButton>
              <CloseDetailsButton className={buttonClass("secondary", "lg")}>{series.text.cancel}</CloseDetailsButton>
            </div>
          </form>
        </ConfirmDetails>
      )}
    </div>
  );
}
