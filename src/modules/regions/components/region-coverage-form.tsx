"use client";
// Áreas da região (#528): busca e marca municípios inteiros ou distritos, mostra a prévia do banco e grava. Só
// apresentação: a regra e a decisão das equipes mistas são do banco (R15); a tela oferece só as `targets` que ele devolve.
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import {
  coverageChanged,
  searchPlaces,
  type Coverage,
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
  units: { id: string; name: string }[];
  text: RegionCoverageText;
  actions: {
    preview: (raw: unknown) => Promise<CoverageResult>;
    save: (raw: unknown) => Promise<CoverageResult>;
    districts: (municipality: number) => Promise<Place[]>;
  };
};

/** O código do distrito começa pelo do município (sete dígitos + dois). */
const municipalityOf = (district: number) => Math.floor(district / 100);

export function RegionCoverageForm({ regionId, municipalities, initial, coveredDistricts, units, text, actions }: Props) {
  const router = useRouter();
  const [baseline, setBaseline] = useState(initial);
  const [munis, setMunis] = useState(() => new Set(initial.municipalities));
  const [dists, setDists] = useState(() => new Map(coveredDistricts.map((d) => [d.code, d.name])));
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState<{ code: number; list: Place[] } | null>(null);
  const [result, setResult] = useState<{ kind: "preview" | "saved"; value: CoverageResult } | null>(null);
  const [decisions, setDecisions] = useState<TeamDecisions>({});
  const [pending, start] = useTransition();
  const names = useMemo(() => new Map(municipalities.map((m) => [m.code, m.name])), [municipalities]);
  const unitName = (id: string) => units.find((u) => u.id === id)?.name ?? id;
  const current: Coverage = { municipalities: [...munis], districts: [...dists.keys()] };
  const changed = coverageChanged(baseline, current, decisions);
  const matches = searchPlaces(municipalities, term);

  // Mudou a marcação: a prévia e as decisões de antes não valem mais.
  const touch = () => {
    setResult(null);
    setDecisions({});
  };
  const toggleMuni = (code: number) => {
    const next = new Set(munis);
    if (!next.delete(code)) next.add(code);
    setMunis(next);
    touch();
  };
  const toggleDist = (place: Place) => {
    const next = new Map(dists);
    if (!next.delete(place.code)) next.set(place.code, place.name);
    setDists(next);
    touch();
  };
  const openDistricts = (code: number) => {
    if (open?.code === code) setOpen(null);
    else start(async () => setOpen({ code, list: await actions.districts(code) }));
  };
  const run = (kind: "preview" | "saved") =>
    start(async () => {
      const value = await (kind === "preview" ? actions.preview : actions.save)({ regionId, ...current, decisions });
      setResult({ kind, value });
      if (kind === "saved" && value.ok) {
        setBaseline(current);
        setDecisions({});
        router.refresh();
      }
    });

  const summary = result?.value.ok ? result.value : null;
  const isPreview = result?.kind === "preview";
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
              <span>{`${name} (${names.get(municipalityOf(code)) ?? municipalityOf(code)})`}</span>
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
      {result && !result.value.ok && (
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
          <p>{`${text.membersMoved}: ${summary.summary.members_moved} · ${text.teamsMoved}: ${summary.summary.teams_moved}`}</p>
          <h5 className="font-bold">{text.livesInArea}</h5>
          <ul aria-label={text.livesInArea}>
            {summary.summary.region_members.map((row) => (
              <li key={row.unit}>{`${unitName(row.unit)}: ${row.members}`}</li>
            ))}
          </ul>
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
                          onChange={() => setDecisions({ ...decisions, [team.team]: target })}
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
        <button type="button" disabled={pending} onClick={() => run("preview")} className={buttonClass("secondary", "lg")}>
          {text.preview}
        </button>
        <button type="button" disabled={pending || !changed} onClick={() => run("saved")} className={buttonClass("primary", "lg")}>
          {text.save}
        </button>
      </div>
    </div>
  );
}
