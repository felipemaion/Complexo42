"use client";
// Áreas da região (#528): busca e marca municípios inteiros ou distritos, mostra a prévia do banco e grava. Só
// apresentação: a regra e a decisão das equipes mistas são do banco (R15); a tela oferece só as `targets` que ele devolve.
// Salvar grava o que a prévia mostrou: só habilita quando o pedido (áreas e decisões) é o da última prévia bem-sucedida.
// Escolher uma decisão refaz a prévia, com debounce: escolhas seguidas viram uma chamada só (#536). Um Salvar recusado
// limpa as decisões e refaz a prévia sozinho. Município inteiro e distritos dele não ficam marcados juntos (#536).
// Prévia curta (#574): a decisão e o Salvar vêm antes de quem mora na área, e a lista mostra só as unidades que mudam
// (esta região, as que perdem área e o estado), mesmo com zero; as outras ficam num <details> fechado, sem os zeros.
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  coverageChanged,
  coverageRequestKey,
  losingRegions,
  municipalityOfDistrict,
  searchPlaces,
  splitAreaMembers,
  toggleDistrict,
  toggleMunicipality,
  type AreaOwner,
  type MarkedAreas,
  type Coverage,
  type CoverageError,
  type CoverageResult,
  type Place,
  type TeamDecisions,
} from "../domain/coverage";
import type { InstanceConfig } from "@/modules/instance";
import { buttonClass, fieldClass, noticeClass } from "@/modules/ui";

export type RegionCoverageText = InstanceConfig["coordination"]["regions"]["coverage"];

type Props = {
  regionId: string;
  municipalities: Place[];
  initial: Coverage;
  coveredDistricts: Place[];
  /** O estado da região: volta a ele quem sai da área, então ele sempre aparece entre as unidades que mudam. */
  stateId: string;
  /** De quem são hoje as áreas das regiões do estado: dá as regiões que perdem área no pedido (#574). */
  owners: AreaOwner[];
  units: { id: string; name: string }[];
  text: RegionCoverageText;
  actions: {
    preview: (raw: unknown) => Promise<CoverageResult>;
    save: (raw: unknown) => Promise<CoverageResult>;
    districts: (municipality: number) => Promise<Place[]>;
  };
};

/** Quanto a prévia espera depois da última escolha de equipe: escolhas seguidas não refazem a realocação cada uma. */
export const PREVIEW_DEBOUNCE_MS = 400;

export function RegionCoverageForm({ regionId, municipalities, initial, coveredDistricts, stateId, owners, units, text, actions }: Props) {
  const router = useRouter();
  const [baseline, setBaseline] = useState(initial);
  const [marked, setMarked] = useState<MarkedAreas>(() => ({
    municipalities: new Set(initial.municipalities),
    districts: new Map(coveredDistricts.map((d) => [d.code, d.name])),
  }));
  const { municipalities: munis, districts: dists } = marked;
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState<{ code: number; list: Place[] } | null>(null);
  const [result, setResult] = useState<{ kind: "preview" | "saved"; value: CoverageResult } | null>(null);
  const [decisions, setDecisions] = useState<TeamDecisions>({});
  /** A chave do pedido da última prévia bem-sucedida; nula: não há prévia que valha. */
  const [previewed, setPreviewed] = useState<string | null>(null);
  /** Por que o Salvar foi recusado: a situação mudou (decisões) ou outro erro. A prévia é refeita em seguida. */
  const [refused, setRefused] = useState<CoverageError | "stale" | null>(null);
  const [pending, start] = useTransition();
  const scheduled = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelScheduled = () => {
    if (scheduled.current) clearTimeout(scheduled.current);
    scheduled.current = null;
  };
  useEffect(() => cancelScheduled, []);
  const names = useMemo(() => new Map(municipalities.map((m) => [m.code, m.name])), [municipalities]);
  const unitName = (id: string) => units.find((u) => u.id === id)?.name ?? id;
  const current: Coverage = { municipalities: [...munis], districts: [...dists.keys()] };
  const changed = coverageChanged(baseline, current, decisions);
  const canSave = changed && previewed === coverageRequestKey(current, decisions);
  const matches = searchPlaces(municipalities, term);

  // Mudou a marcação: a prévia e as decisões de antes não valem mais.
  const touch = () => {
    cancelScheduled();
    setResult(null);
    setDecisions({});
    setPreviewed(null);
    setRefused(null);
  };
  const toggleMuni = (code: number) => {
    setMarked(toggleMunicipality(marked, code));
    touch();
  };
  const toggleDist = (place: Place) => {
    setMarked(toggleDistrict(marked, place));
    touch();
  };
  const openDistricts = (code: number) => {
    if (open?.code === code) setOpen(null);
    else start(async () => setOpen({ code, list: await actions.districts(code) }));
  };
  const preview = async (chosen: TeamDecisions) => {
    setPreviewed(null);
    const value = await actions.preview({ regionId, ...current, decisions: chosen });
    setResult({ kind: "preview", value });
    if (value.ok) setPreviewed(coverageRequestKey(current, chosen));
  };
  const runPreview = (chosen: TeamDecisions = decisions) => {
    cancelScheduled();
    start(async () => {
      setRefused(null);
      await preview(chosen);
    });
  };
  const choose = (team: string, target: string) => {
    const next = { ...decisions, [team]: target };
    setDecisions(next);
    cancelScheduled();
    scheduled.current = setTimeout(() => runPreview(next), PREVIEW_DEBOUNCE_MS);
  };
  const save = () => {
    cancelScheduled();
    start(async () => {
      setRefused(null);
      const value = await actions.save({ regionId, ...current, decisions });
      if (value.ok) {
        setResult({ kind: "saved", value });
        setBaseline(current);
        setDecisions({});
        setPreviewed(null);
        router.refresh();
        return;
      }
      // Recusado: as decisões podem não valer mais (PT409, PT422 invalid_decision). Limpa e refaz a prévia.
      setRefused(value.error === "decision_required" || value.error === "invalid_decision" ? "stale" : value.error);
      setDecisions({});
      await preview({});
    });
  };

  const summary = result?.value.ok ? result.value : null;
  const isPreview = result?.kind === "preview";
  const members = summary?.summary.region_members;
  const lives = members ? splitAreaMembers(members, new Set([regionId, stateId, ...losingRegions(owners, regionId, current)])) : null;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-lg">{text.intro}</p>
      <h4 className="text-lg font-bold">{text.marked}</h4>
      {munis.size + dists.size === 0 ? (
        <p>{text.none}</p>
      ) : (
        <ul className="flex flex-col gap-2" aria-label={text.marked}>
          {[...munis].map((code) => (
            <li key={`m${code}`} className="flex items-center justify-between gap-3">
              <span>{`${names.get(code) ?? code} (${text.whole})`}</span>
              <button type="button" onClick={() => toggleMuni(code)} className={buttonClass("secondary", "md")}>
                {text.remove}
              </button>
            </li>
          ))}
          {[...dists].map(([code, name]) => (
            <li key={`d${code}`} className="flex items-center justify-between gap-3">
              <span>{`${name} (${names.get(municipalityOfDistrict(code)) ?? municipalityOfDistrict(code)})`}</span>
              <button type="button" onClick={() => toggleDist({ code, name })} className={buttonClass("secondary", "md")}>
                {text.remove}
              </button>
            </li>
          ))}
        </ul>
      )}
      <label className="flex flex-col gap-2 text-lg font-semibold">
        {text.searchLabel}
        <input type="search" value={term} onChange={(event) => setTerm(event.target.value)} className={fieldClass()} />
      </label>
      {term.trim() !== "" && matches.length === 0 && <p>{text.noMatch}</p>}
      <ul className="flex flex-col gap-2">
        {matches.map((place) => (
          <li key={place.code} className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-lg">
                <input type="checkbox" checked={munis.has(place.code)} onChange={() => toggleMuni(place.code)} />
                {place.name}
              </label>
              <button
                type="button"
                aria-expanded={open?.code === place.code}
                aria-label={`${text.districts} · ${place.name}`}
                onClick={() => openDistricts(place.code)}
                className={buttonClass("secondary", "md")}
              >
                {text.districts}
              </button>
            </div>
            {open?.code === place.code &&
              (open.list.length === 0 ? (
                <p className="pl-6">{text.noDistricts}</p>
              ) : (
                <ul className="flex flex-col gap-1 pl-6" aria-label={`${text.districts} · ${place.name}`}>
                  {open.list.map((district) => (
                    <li key={district.code}>
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={dists.has(district.code)} onChange={() => toggleDist(district)} />
                        {district.name}
                      </label>
                    </li>
                  ))}
                </ul>
              ))}
          </li>
        ))}
      </ul>
      {refused && (
        <p role="alert" className={noticeClass("error")}>
          {refused === "stale" ? text.stale : text.errors[refused]}
        </p>
      )}
      {result && !result.value.ok && result.value.error !== refused && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[result.value.error]}
        </p>
      )}
      {result?.kind === "saved" && result.value.ok && (
        <p role="status" className={noticeClass("success")}>
          {text.saved}
        </p>
      )}
      {summary && (
        <section className="flex flex-col gap-3" aria-label={isPreview ? text.previewTitle : text.saved}>
          {isPreview && <h4 className="text-lg font-bold">{text.previewTitle}</h4>}
          <p>
            {`${text.membersMoved}: ${summary.summary.members_moved}`}
            {/* Ninguém volta para o estado: o parêntese não aparece. */}
            {summary.summary.members_to_state > 0 && ` (${text.membersToState}: ${summary.summary.members_to_state})`}
            {` · ${text.teamsMoved}: ${summary.summary.teams_moved}`}
          </p>
          {summary.summary.moved_teams.length > 0 && (
            <>
              <h5 className="font-bold">{text.teamsMoved}</h5>
              <ul aria-label={text.teamsMoved} className="flex flex-col gap-1">
                {summary.summary.moved_teams.map((move) => (
                  <li key={move.team}>{`${summary.teams[move.team] ?? move.team}: ${unitName(move.from)} → ${unitName(move.to)}`}</li>
                ))}
              </ul>
            </>
          )}
          {isPreview && summary.summary.mixed_teams.length > 0 && (
            <fieldset className="flex flex-col gap-3">
              <legend className="font-bold">{text.mixedTitle}</legend>
              {summary.summary.mixed_teams.map((team) => {
                const name = summary.teams[team.team] ?? team.team;
                return (
                  <div key={team.team} role="radiogroup" aria-label={name} className="flex flex-col gap-1">
                    <span className="font-semibold">{team.decision_required ? `${name} (${text.decisionRequired})` : name}</span>
                    {team.targets.map((target) => (
                      <label key={target} className="flex items-center gap-2">
                        <input
                          type="radio"
                          name={`team-${team.team}`}
                          checked={(decisions[team.team] ?? team.decided) === target}
                          disabled={pending}
                          onChange={() => choose(team.team, target)}
                        />
                        {unitName(target)}
                      </label>
                    ))}
                  </div>
                );
              })}
            </fieldset>
          )}
        </section>
      )}
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={pending} onClick={() => runPreview()} className={buttonClass("secondary", "lg")}>
          {text.preview}
        </button>
        <button type="button" disabled={pending || !canSave} onClick={save} className={buttonClass("primary", "lg")}>
          {text.save}
        </button>
      </div>
      {/* Só a prévia traz quem mora em cada área: no Salvar, o banco não refaz essa conta (#536). */}
      {lives && lives.changing.length + lives.others.length > 0 && (
        <section className="flex flex-col gap-2" aria-label={text.livesInArea}>
          <h5 className="font-bold">{text.livesInArea}</h5>
          {lives.changing.length > 0 && (
            <ul aria-label={text.livesInArea}>
              {lives.changing.map((row) => (
                <li key={row.unit}>{`${unitName(row.unit)}: ${row.members}`}</li>
              ))}
            </ul>
          )}
          {lives.others.length > 0 && (
            <details>
              <summary className="cursor-pointer font-semibold">{text.otherRegions}</summary>
              <ul aria-label={text.otherRegions} className="pt-1">
                {lives.others.map((row) => (
                  <li key={row.unit}>{`${unitName(row.unit)}: ${row.members}`}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
    </div>
  );
}
