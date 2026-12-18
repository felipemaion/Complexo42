// Filtros da missão por GET (ADR 0024 §5), comuns ao quadro e à lista. Sem JavaScript: só valores conhecidos vêm da URL.
import Link from "next/link";
import { instance } from "@config/instance";
import { filterQuery, filterValues, situationFilters, type MissionFilter, type TeamWork } from "@/modules/team-work";
import { buttonClass, fieldClass, textLinkClass } from "@/modules/ui";
import { Field } from "./forms";

const text = instance.teamWork;

/** Filtros por GET (sem JavaScript): pessoa e situação. "Limpar filtros" só aparece com filtro ligado. */
export function MissionFilters({ path, filter, team, me }: Readonly<{ path: string; filter: MissionFilter; team: TeamWork; me: string }>) {
  const others = team.people.filter((p) => p.isMember && p.id !== me);
  const values = filterValues(filter);
  const filtered = filterQuery(filter) !== "";
  // Recolhido sem filtro ligado, para as tarefas subirem no celular (como a busca de pessoas, #714).
  return (
    <details open={filtered} className="group min-w-0 rounded-control border border-line px-3" data-testid="filters">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-lg font-semibold [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="transition-transform group-open:rotate-90 motion-reduce:transition-none">
          ▸
        </span>
        {text.filterLegend}
      </summary>
        <form method="get" action={path} className="flex min-w-0 flex-col gap-3 pb-3 sm:flex-row sm:flex-wrap sm:items-end" aria-label={text.filterLegend}>
          <Field label={text.filterPerson}>
            <select name="pessoa" defaultValue={values.pessoa} className={fieldClass()}>
              <option value="todas">{text.personAll}</option>
              <option value="minhas">{text.onlyMine}</option>
              <option value="ninguem">{text.personNone}</option>
              {others.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name ?? text.unnamed}
                </option>
              ))}
            </select>
          </Field>
          <Field label={text.filterSituation}>
            <select name="situacao" defaultValue={values.situacao} className={fieldClass()}>
              {situationFilters.map((s) => (
                <option key={s} value={filterValues({ person: "all", situation: s }).situacao}>
                  {text.situations[s]}
                </option>
              ))}
            </select>
          </Field>
          <button type="submit" className={buttonClass("secondary", "md")}>
            {text.applyFilters}
          </button>
          {filtered && (
            <Link href={path} className={`${textLinkClass()} self-start sm:self-center`}>
              {text.clearFilters}
            </Link>
          )}
        </form>
    </details>
  );
}
