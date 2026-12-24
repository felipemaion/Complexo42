"use client";
// A tela da busca de pessoas (#23, #420). O formulário vai por POST à server action, que devolve os dados do resultado
// como estado: o nome ou e-mail buscado não entra na URL. Sem JavaScript, o Next trata o mesmo formulário no servidor e
// desenha a página já com o resultado. A lista mostra nome, equipe, município e as habilidades; nunca contato (#48).
import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";
import type { InstanceConfig } from "@/modules/instance";
import { SkillChips } from "@/modules/skills/components/skill-chips";
import { SkillSearchPicker } from "@/modules/skills/components/skill-search-picker";
import {
  activeFilterCount,
  maxSearchSkills,
  searchQueryString,
} from "@/modules/skills/domain/search-params";
import {
  buttonClass,
  cardClass,
  fieldClass,
  noticeClass,
  textLinkClass,
} from "@/modules/ui";
import { scopedHref } from "@/modules/navigation/domain/scope-param";
import { addMembersAction } from "../equipes/actions";
import { searchPeopleAction } from "./actions";
import type { SearchData } from "./search-data";

const field = fieldClass();
const button = buttonClass("secondary", "lg");

type Props = {
  initial: SearchData;
  text: InstanceConfig["skills"]["search"];
  teamsText: InstanceConfig["teams"];
  historyLabel: string;
  /** "Remanejar" (#743): o link aparece só em quem `relocatable_people` devolve. */
  relocateLabel: string;
  /** "Pedir remanejamento" (#753): só em quem `relocation_requestable_people` devolve. */
  requestLabel: string;
  /** As coortes da instância, já com o nome (#519). */
  cohorts: { year: number; label: string }[];
};

export function PeopleSearch({
  initial,
  text,
  teamsText,
  historyLabel,
  relocateLabel,
  requestLabel,
  cohorts,
}: Readonly<Props>) {
  const [posted, action] = useActionState(searchPeopleAction, null);
  const data = posted ?? initial;
  const {
    catalog,
    teams,
    municipalities,
    filters,
    q,
    current,
    result,
    managed,
    relocatable,
    requestable,
    access,
    escopo,
  } = data;
  const canRelocate = new Set(relocatable);
  const canRequest = new Set(requestable);
  const skillById = new Map(catalog.map((skill) => [skill.id, skill]));
  // A contagem fica sempre montada, para o leitor de tela anunciar a resposta; se o botão usado sumiu (a última
  // página), o foco vai para ela em vez de se perder no começo do documento.
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (posted && document.activeElement === document.body)
      status.current?.focus();
  }, [posted]);
  const picker = (
    <SkillSearchPicker
      skills={catalog}
      selected={filters.skillIds}
      max={maxSearchSkills}
      text={{ skillLabel: text.skillLabel, removeSkill: text.removeSkill }}
    />
  );
  const mode = (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-lg font-semibold">{text.modeLabel}</legend>
      <label className="flex min-h-12 items-center gap-3 text-lg">
        <input
          type="radio"
          name="modo"
          value="todas"
          defaultChecked={filters.mode === "all"}
          className="size-6 accent-primary"
        />
        {text.modeAll}
      </label>
      <label className="flex min-h-12 items-center gap-3 text-lg">
        <input
          type="radio"
          name="modo"
          value="qualquer"
          defaultChecked={filters.mode === "any"}
          className="size-6 accent-primary"
        />
        {text.modeAny}
      </label>
    </fieldset>
  );
  // Habilidades contam em "Mais filtros" só quando estão lá dentro (quem busca por nome).
  const inUse = activeFilterCount(access.byName ? filters : { ...filters, skillIds: [] });
  let message = "";
  if (result?.ok && result.people.length === 0) message = text.noResults;
  else if (result?.ok && result.total !== undefined)
    message = text.found.replace("{count}", String(result.total));
  return (
    <div className="contents">
      <form action={action} className={cardClass()}>
        <input type="hidden" name="atual" value={current} />
        {escopo && <input type="hidden" name="escopo" value={escopo} />}
        {/* Nome ou e-mail: só o gestor (#540, PR 7b); o coordenador de casa busca por habilidade e coorte. */}
        {access.byName && (
          <div className="flex flex-col gap-1">
            <label htmlFor="people-query" className="text-lg font-semibold">
              {text.queryLabel}
            </label>
            <input
              id="people-query"
              name="q"
              type="text"
              maxLength={254}
              defaultValue={q ?? ""}
              autoComplete="off"
              aria-describedby="people-query-help"
              className={field}
            />
            <p id="people-query-help" className="text-base text-ink-muted">
              {text.queryHelp}
              {escopo && ` ${text.emailAllScopes}`}
            </p>
          </div>
        )}
        {/* Quem busca por nome vê só o nome e o botão; o coordenador de casa, que busca por habilidade, as habilidades e o
            modo que as combina (nada que esteja valendo fica escondido, revisão do #714). */}
        {!access.byName && picker}
        {!access.byName && mode}
        {/* O resto em "Mais filtros" (UX B5: todos abertos davam ~2.400 px em 390). Abre sozinho quando há filtro em uso,
            para nenhum valer escondido, e o resumo diz quantos. Fechado, os campos vão no envio do mesmo jeito. */}
        <details open={inUse > 0} className="group rounded-control border border-line px-3" data-testid="people-more-filters">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-lg font-semibold [&::-webkit-details-marker]:hidden">
            <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90 motion-reduce:transition-none">
              ›
            </span>
            {inUse > 0 ? text.moreFiltersInUse.replace("{count}", String(inUse)) : text.moreFilters}
          </summary>
          <div className="flex flex-col gap-4 pt-2 pb-4">
            {access.byName && picker}
            {access.byName && mode}
            {/* UF, município e equipe: só para o gestor (#540, PR 7b). O coordenador de casa já está recortado à casa no
                território dele, e a lista de equipes do escopo não serve para ele. */}
            {access.byName && (
              <>
                <label className="flex flex-col gap-1 text-lg font-semibold">
                  {text.stateLabel}
                  <input
                    name="uf"
                    type="text"
                    maxLength={2}
                    defaultValue={filters.state ?? ""}
                    autoComplete="off"
                    className={field}
                  />
                </label>
                {filters.state ? (
                  <label className="flex flex-col gap-1 text-lg font-semibold">
                    {text.municipalityLabel}
                    <select
                      key={filters.municipality ?? ""}
                      name="mun"
                      defaultValue={
                        filters.municipality === undefined
                          ? ""
                          : String(filters.municipality)
                      }
                      className={field}
                    >
                      <option value="">{text.municipalityAny}</option>
                      {municipalities.map((m) => (
                        <option key={m.code} value={m.code}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <p className="text-base text-ink-muted">
                    {text.municipalityHint}
                  </p>
                )}
                <label className="flex flex-col gap-1 text-lg font-semibold">
                  {text.teamFilterLabel}
                  <select
                    key={filters.unit ?? ""}
                    name="equipe"
                    defaultValue={filters.unit ?? ""}
                    className={field}
                  >
                    <option value="">{text.teamAny}</option>
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label className="flex min-h-12 items-center gap-3 text-lg">
              <input
                type="checkbox"
                name="sem"
                value="1"
                defaultChecked={filters.noTeam === true}
                className="size-6 accent-primary"
              />
              {text.noTeamLabel}
            </label>
            <fieldset
              className="flex flex-col gap-2"
              aria-describedby="people-cohort-hint"
            >
              <legend className="text-lg font-semibold">{text.cohortLegend}</legend>
              <p id="people-cohort-hint" className="text-base text-ink-muted">
                {text.cohortHint}
              </p>
              <label className="flex min-h-12 items-center gap-3 text-lg">
                <input
                  type="checkbox"
                  name="t"
                  value="todas"
                  defaultChecked={filters.cohorts === "all"}
                  className="size-6 accent-primary"
                />
                {text.cohortAny}
              </label>
              <div className="grid gap-x-4 sm:grid-cols-2">
                {cohorts.map((cohort) => (
                  <label
                    key={cohort.year}
                    className="flex min-h-12 items-center gap-3 text-lg"
                  >
                    <input
                      type="checkbox"
                      name="t"
                      value={cohort.year}
                      defaultChecked={
                        Array.isArray(filters.cohorts) &&
                        filters.cohorts.includes(cohort.year)
                      }
                      className="size-6 accent-primary"
                    />
                    {cohort.label}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        </details>
        <button type="submit" className={buttonClass("primary", "lg")}>
          {text.submitButton}
        </button>
      </form>
      {/* O aviso só depois de tentar buscar (envio ou busca na URL), não ao abrir a tela. */}
      {result === null && (posted !== null || current !== "") && (
        <p className="text-lg">
          {access.byName ? text.choose : text.chooseHouse}
        </p>
      )}
      {result && !result.ok && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[result.error]}
        </p>
      )}
      <p
        ref={status}
        role="status"
        tabIndex={-1}
        className={message ? "text-lg" : "sr-only"}
      >
        {message}
      </p>
      {result?.ok && result.people.length > 0 && (
        <>
          <form action={addMembersAction} className="flex flex-col gap-4">
            {managed && managed.teams.length > 0 ? (
              <fieldset className={cardClass()}>
                <legend className="text-lg font-semibold">
                  {teamsText.select.legend}
                </legend>
                <label htmlFor="pick-team" className="text-lg font-semibold">
                  {teamsText.select.teamLabel}
                </label>
                <select
                  id="pick-team"
                  name="equipe"
                  required
                  defaultValue=""
                  className={field}
                >
                  <option value="" disabled>
                    {teamsText.select.chooseTeam}
                  </option>
                  {managed.teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.parentName ? `${t.name} (${t.parentName})` : t.name}
                    </option>
                  ))}
                </select>
                <button type="submit" className={buttonClass("primary", "lg")}>
                  {teamsText.select.addButton}
                </button>
              </fieldset>
            ) : (
              managed && (
                <p className={noticeClass("info")}>
                  {teamsText.select.noTeams}{" "}
                  <Link href="/coordenacao/equipes" className={textLinkClass()}>
                    {teamsText.select.createLink}
                  </Link>
                </p>
              )
            )}
            <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {result.people.map((person) => (
                <li
                  key={person.id}
                  className={`${cardClass()} gap-2`}
                  data-testid="person-result"
                  data-person-id={person.id}
                >
                  {managed && managed.teams.length > 0 && (
                    <label className="flex min-h-12 items-center gap-3 text-lg">
                      <input
                        type="checkbox"
                        name="pessoa"
                        value={person.id}
                        aria-label={`${teamsText.select.pickLabel} ${person.name ?? text.unreadableName}`}
                        className="size-6 accent-primary"
                      />
                      {teamsText.select.pickLabel}
                    </label>
                  )}
                  <p className="text-xl font-semibold">
                    <Link
                      href={`/pessoas/${person.id}`}
                      className={textLinkClass()}
                    >
                      {person.name ?? text.unreadableName}
                    </Link>
                  </p>
                  <p className="text-lg">
                    {[person.municipality, person.state]
                      .filter(Boolean)
                      .join(" / ")}{" "}
                    · {text.teamLabel}: {person.team ?? text.noTeam}
                  </p>
                  {access.teamWork && (
                    <Link
                      href={`/coordenacao/pessoas/${person.id}/historico`}
                      className={`${textLinkClass()} self-start text-base`}
                      aria-label={`${historyLabel}: ${person.name ?? text.unreadableName}`}
                    >
                      {historyLabel}
                    </Link>
                  )}
                  {canRelocate.has(person.id) && (
                    <Link
                      href={`/coordenacao/pessoas/${person.id}/remanejar`}
                      prefetch={false}
                      className={`${textLinkClass()} self-start text-base`}
                      aria-label={`${relocateLabel}: ${person.name ?? text.unreadableName}`}
                      data-testid="relocate-link"
                    >
                      {relocateLabel}
                    </Link>
                  )}
                  {canRequest.has(person.id) && (
                    <Link
                      href={`/coordenacao/pessoas/${person.id}/pedir-remanejamento`}
                      prefetch={false}
                      className={`${textLinkClass()} self-start text-base`}
                      aria-label={`${requestLabel}: ${person.name ?? text.unreadableName}`}
                      data-testid="relocation-request-link"
                    >
                      {requestLabel}
                    </Link>
                  )}
                  <SkillChips
                    skills={person.skillIds.flatMap(
                      (id) => skillById.get(id) ?? [],
                    )}
                    highlight={filters.skillIds}
                    compact
                  />
                  {filters.skillIds.length > 0 && (
                    <p className="text-base text-ink-muted">
                      {text.inCommon.replace(
                        "{count}",
                        String(person.commonCount),
                      )}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </form>
          {result.nextQuery && (
            <Link
              href={scopedHref("/coordenacao/pessoas", escopo, result.nextQuery)}
              className={button}
            >
              {text.more}
            </Link>
          )}
          {result.nextPage && (
            <form action={action} className="flex flex-col">
              {[...new URLSearchParams(searchQueryString(filters))].map(
                ([name, value], n) => (
                  <input key={n} type="hidden" name={name} value={value} />
                ),
              )}
              <input type="hidden" name="q" value={q} />
              <input type="hidden" name="pag" value={result.nextPage} />
              <input
                type="hidden"
                name="resto"
                value={result.rest?.join(",") ?? ""}
              />
              <input type="hidden" name="total" value={result.total ?? 0} />
              <input type="hidden" name="atual" value={current} />
              {escopo && <input type="hidden" name="escopo" value={escopo} />}
              <button type="submit" className={button}>
                {text.more}
              </button>
            </form>
          )}
        </>
      )}
    </div>
  );
}
