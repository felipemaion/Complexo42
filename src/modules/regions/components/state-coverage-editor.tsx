"use client";
// Mapa do estado (#541): pinta várias regiões na mesma sessão e grava tudo de uma vez. O SVG chega pronto do servidor
// (children); aqui só se pinta pelo CSS e se trata o clique por delegação, lendo o `data-code`. A contagem vem da prévia
// do banco (`p_dry_run`), refeita com debounce a cada mudança; o Salvar só vale para o pedido da última prévia. A lista
// é a mesma divisão para teclado e leitor de tela. Quem decide é o banco (R15): a tela só oferece as `targets` dele.
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, useTransition, type MouseEvent, type ReactNode } from "react";
import { searchPlaces, type Place, type TeamDecisions } from "../domain/coverage";
import {
  districtKey,
  mapFillRules,
  municipalityKey,
  municipalityPaint,
  paintChanged,
  paintDistrict,
  paintFromCoverage,
  paintMunicipality,
  paintWholeMunicipality,
  regionColors,
  changedCoverageRegions,
  stateRequestKey,
  type Brush,
  type Paint,
  type RegionCoverage,
  type StateCoverageError,
  type StateCoverageResult,
} from "../domain/state-coverage";
import { lookupOwn } from "@/lib/lookup-own";
import type { InstanceConfig } from "@/modules/instance";
import { buttonClass, cardClass, fieldClass, noticeClass } from "@/modules/ui";

type RegionsText = InstanceConfig["coordination"]["regions"];
export type StateCoverageText = {
  map: RegionsText["map"];
  coverage: RegionsText["coverage"];
};
type View = "state" | "capital";

type Props = Readonly<{
  stateId: string;
  regions: readonly { id: string; name: string }[];
  municipalities: readonly Place[];
  capital: Readonly<{ code: number; districts: readonly Place[] }>;
  initial: readonly RegionCoverage[];
  /** A versão da cobertura que o servidor leu com `initial` (`state_coverage_version`). */
  version: string;
  text: StateCoverageText;
  actions: Readonly<{
    preview: (raw: unknown) => Promise<StateCoverageResult>;
    save: (raw: unknown) => Promise<StateCoverageResult>;
  }>;
  children: ReactNode;
}>;

/** Espera depois do último clique antes de pedir a prévia: pintar várias áreas seguidas faz um pedido só. */
const PREVIEW_DEBOUNCE_MS = 500;
/** Zoom do mapa: de 1× (o estado inteiro) a 8×, dobrando a cada clique; os municípios menores têm uns 3 px a 1×. */
const ZOOM_MIN = 1;
const ZOOM_MAX = 8;
const SPLIT_VALUE = "split";
const SWATCH = "inline-block h-3.5 w-3.5 shrink-0 rounded-control border border-line";

export function StateCoverageEditor({ stateId, regions, municipalities, capital, initial, version, text, actions, children }: Props) {
  const mapId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const router = useRouter();
  const [baseline, setBaseline] = useState<Paint>(() => paintFromCoverage(initial));
  const [paint, setPaint] = useState<Paint>(baseline);
  /** A versão da base com que se pinta: a do servidor, ou a que o último Salvar devolveu. */
  const [baseVersion, setBaseVersion] = useState(version);
  const [seenVersion, setSeenVersion] = useState(version);
  const [brush, setBrush] = useState<Brush>(regions[0]?.id ?? null);
  const [view, setView] = useState<View>("state");
  const [zoom, setZoom] = useState(ZOOM_MIN);
  const [term, setTerm] = useState("");
  /** O rótulo do hover é escrito direto no DOM: passar o mouse no mapa não re-renderiza a lista de 645 áreas. */
  const hoverLabel = useRef<HTMLParagraphElement>(null);
  const setHover = (label: string) => {
    if (hoverLabel.current) hoverLabel.current.textContent = label;
  };
  const [decisions, setDecisions] = useState<TeamDecisions>({});
  const [preview, setPreview] = useState<{
    key: string;
    value: StateCoverageResult;
  } | null>(null);
  /** A contagem de quando a tela abriu ou da última gravação: base do "+n na prévia". */
  const [baseCounts, setBaseCounts] = useState<Record<string, number> | null>(null);
  const [refused, setRefused] = useState<StateCoverageError | "stale" | null>(null);
  const [saved, setSaved] = useState(false);
  const [retry, setRetry] = useState(0);
  const [saving, startSave] = useTransition();
  const latestKey = useRef("");

  // O servidor releu a base (depois de um Salvar ou da recusa por base velha): se ela não é a desta tela, recomeça dela.
  if (version !== seenVersion) {
    setSeenVersion(version);
    if (version !== baseVersion) {
      const fresh = paintFromCoverage(initial);
      setBaseline(fresh);
      setPaint(fresh);
      setBaseVersion(version);
      setDecisions({});
      setBaseCounts(null);
      setSaved(false);
    }
  }

  const regionIds = useMemo(() => regions.map((region) => region.id), [regions]);
  const colors = useMemo(() => regionColors(regionIds), [regionIds]);
  const regionName = (id: string) => regions.find((region) => region.id === id)?.name ?? text.map.noRegion;
  const unitName = (id: string) => (id === stateId ? text.map.unassigned : regionName(id));
  const names = useMemo(() => {
    const all = new Map<string, string>();
    for (const place of municipalities) all.set(String(place.code), place.name);
    for (const place of capital.districts) all.set(String(place.code), place.name);
    return all;
  }, [municipalities, capital.districts]);
  const districtCodes = useMemo(() => capital.districts.map((place) => place.code), [capital.districts]);

  const key = stateRequestKey(paint, decisions);
  const baselineKey = stateRequestKey(baseline);
  const isChanged = paintChanged(baseline, paint, decisions);
  const current = preview?.key === key ? preview.value : null;
  const summary = current?.ok ? current : null;
  const canSave = isChanged && summary !== null && !saving;

  // A prévia ao vivo: espera o debounce; resposta de um pedido que já mudou é descartada.
  useEffect(() => {
    latestKey.current = key;
    const request = {
      stateId,
      regions: changedCoverageRegions(regionIds, baseline, paint),
      decisions,
      version: baseVersion,
    };
    const timer = setTimeout(async () => {
      // Falha de rede: mostra o erro em vez de ficar em "Calculando…"; o Salvar segue desabilitado.
      const value = await actions.preview(request).catch((): StateCoverageResult => ({ ok: false, error: "failed" }));
      if (latestKey.current !== key) return;
      setPreview({ key, value });
      if (value.ok && key === baselineKey && Object.keys(decisions).length === 0) {
        setBaseCounts(Object.fromEntries(value.summary.region_members.map((row) => [row.unit, row.members])));
      }
    }, PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // `key` resume a pintura e as decisões; `retry` refaz a prévia depois de um Salvar recusado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, retry, baseVersion]);

  // Enquanto salva, a edição fica travada: o que se grava é o que a prévia mostrou, e nada se perde no fim.
  const change = (next: Paint) => {
    if (saving) return;
    setPaint(next);
    setDecisions({});
    setRefused(null);
    setSaved(false);
  };
  /** A região do distrito da capital: a dele, ou a da cidade inteira. */
  const districtOwner = (code: number): string | undefined =>
    lookupOwn(paint, districtKey(code)) ?? lookupOwn(paint, municipalityKey(capital.code));
  const paintCode = (code: number) => {
    if (view === "state" && code === capital.code) return setView("capital");
    change(view === "state" ? paintMunicipality(paint, code, brush) : paintDistrict(paint, code, brush, districtCodes));
  };
  const codeAt = (event: MouseEvent<HTMLElement>): number | null => {
    const target = (event.target as Element).closest("[data-code]");
    const code = Number(target?.getAttribute("data-code"));
    return Number.isInteger(code) && code > 0 ? code : null;
  };
  const onMapClick = (event: MouseEvent<HTMLElement>) => {
    const code = codeAt(event);
    if (code !== null) paintCode(code);
  };
  const onMapHover = (event: MouseEvent<HTMLElement>) => {
    const code = codeAt(event);
    if (code === null) return setHover("");
    const region = view === "state" ? municipalityPaint(paint, code) : null;
    const owner =
      region === null ? districtOwner(code) : region.kind === "region" ? region.region : region.kind === "split" ? SPLIT_VALUE : undefined;
    const label = owner === undefined ? text.map.noRegion : owner === SPLIT_VALUE ? text.map.split : regionName(owner);
    setHover(`${names.get(String(code)) ?? code} · ${label}`);
  };
  const choose = (team: string, target: string) => {
    if (!saving) setDecisions({ ...decisions, [team]: target });
  };
  const undo = () => change(baseline);
  const save = () =>
    startSave(async () => {
      setRefused(null);
      const value = await actions.save({
        stateId,
        regions: changedCoverageRegions(regionIds, baseline, paint),
        decisions,
        version: baseVersion,
      });
      if (value.ok) {
        setBaseline(paint);
        setBaseVersion(value.summary.version);
        setDecisions({});
        setBaseCounts(Object.fromEntries(value.summary.region_members.map((row) => [row.unit, row.members])));
        setSaved(true);
        return;
      }
      // Base velha: outra aba ou pessoa salvou. Avisa e pede ao servidor a base nova (a tela recomeça dela).
      if (value.error === "outdated") {
        setRefused("outdated");
        router.refresh();
        return;
      }
      // Recusado: as decisões podem não valer mais (PT409, PT422 invalid_decision). Limpa e refaz a prévia.
      setRefused(value.error === "decision_required" || value.error === "invalid_decision" ? "stale" : value.error);
      setDecisions({});
      setRetry((count) => count + 1);
    });

  const counts = Object.fromEntries((summary?.summary.region_members ?? []).map((row) => [row.unit, row.members]));
  const delta = (unit: string): number => {
    const now = lookupOwn(counts, unit);
    return baseCounts && now !== undefined ? now - (lookupOwn(baseCounts, unit) ?? 0) : 0;
  };
  const scope = `#${mapId}`;
  const wholeCapital = lookupOwn(colors, lookupOwn(paint, municipalityKey(capital.code)));
  const css = [
    mapFillRules(paint, colors, scope),
    wholeCapital ? `${scope} [data-map="capital"] path{fill:${wholeCapital}}` : "",
    `${scope} [data-map="${view === "state" ? "capital" : "state"}"]{display:none}`,
  ].join("\n");
  const places = view === "state" ? municipalities : capital.districts;
  const rows = term.trim() === "" ? places : searchPlaces(places, term, places.length);
  const mixed = summary?.summary.mixed_teams ?? [];
  const failure = current && !current.ok ? current.error : null;
  // A prévia também acusa a base velha: pede a base nova ao servidor.
  useEffect(() => {
    if (failure === "outdated") router.refresh();
  }, [failure, router]);
  const errorText = (error: StateCoverageError | "stale"): string =>
    error === "stale" ? text.coverage.stale : error === "outdated" ? text.map.outdated : text.coverage.errors[error];

  const valueOf = (code: number): string => {
    if (view === "capital") return districtOwner(code) ?? "";
    const state = municipalityPaint(paint, code);
    return state.kind === "region" ? state.region : state.kind === "split" ? SPLIT_VALUE : "";
  };
  const pick = (code: number, value: string) => {
    const chosen = value === "" ? null : value;
    change(view === "state" ? paintWholeMunicipality(paint, code, chosen) : paintDistrict(paint, code, chosen, districtCodes));
  };

  return (
    <div className="flex flex-col gap-5">
      <p className="max-w-prose text-lg">{text.map.intro}</p>
      <div className="flex flex-wrap items-start gap-5">
        <section aria-label={text.map.title} className={`${cardClass()} flex min-w-0 flex-[999_1_560px] flex-col gap-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {view === "capital" && (
                <button type="button" onClick={() => setView("state")} className={buttonClass("secondary", "md")}>
                  {text.map.backToState}
                </button>
              )}
              <p className="font-semibold">{view === "state" ? text.map.stateView : text.map.capitalView}</p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                aria-label={text.map.zoomOut}
                disabled={zoom <= ZOOM_MIN}
                onClick={() => setZoom(zoom / 2)}
                className={buttonClass("secondary", "md")}
              >
                −
              </button>
              <button
                type="button"
                aria-label={text.map.zoomIn}
                disabled={zoom >= ZOOM_MAX}
                onClick={() => setZoom(zoom * 2)}
                className={buttonClass("secondary", "md")}
              >
                +
              </button>
              <button
                type="button"
                disabled={zoom === ZOOM_MIN}
                onClick={() => setZoom(ZOOM_MIN)}
                className={buttonClass("secondary", "md")}
              >
                {text.map.zoomReset}
              </button>
            </div>
          </div>
          <div role="group" aria-label={text.map.brushLabel} className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-ink-muted">{text.map.brushLabel}:</span>
            {regions.map((region) => (
              <button
                key={region.id}
                type="button"
                aria-pressed={brush === region.id}
                onClick={() => setBrush(region.id)}
                className={buttonClass(brush === region.id ? "primary" : "secondary", "md")}
              >
                <span aria-hidden="true" className={`${SWATCH} mr-2`} style={{ background: lookupOwn(colors, region.id) }} />
                {region.name}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={brush === null}
              onClick={() => setBrush(null)}
              className={buttonClass(brush === null ? "primary" : "secondary", "md")}
            >
              {text.map.erase}
            </button>
            {view === "capital" && (
              <button
                type="button"
                onClick={() => change(paintWholeMunicipality(paint, capital.code, brush))}
                className={buttonClass("secondary", "md")}
              >
                {text.map.paintCapital}
              </button>
            )}
          </div>
          <style>{css}</style>
          <div className="max-h-[640px] overflow-auto rounded-card bg-canvas">
            {/* O mapa é a forma rápida para quem vê; a lista abaixo é a mesma divisão para teclado e leitor de tela. */}
            <div
              id={mapId}
              data-testid="state-map"
              style={{ width: `${zoom * 100}%` }}
              onClick={onMapClick}
              onMouseOver={onMapHover}
              onMouseLeave={() => setHover("")}
            >
              {children}
            </div>
          </div>
          <p ref={hoverLabel} className="min-h-6 text-sm text-ink-muted" />
          <p className="text-sm text-ink-muted">{view === "state" ? text.map.stateHint : text.map.capitalHint}</p>
        </section>
        <aside className="flex min-w-0 flex-[1_1_320px] flex-col gap-4">
          <section aria-labelledby="map-legend" className={`${cardClass()} flex flex-col gap-2`}>
            <h3 id="map-legend" className="text-xl font-bold">
              {text.map.legendTitle}
            </h3>
            <ul className="flex flex-col gap-2">
              {[...regions, { id: stateId, name: text.map.unassigned }].map((unit) => (
                <li key={unit.id} className="flex items-center gap-3">
                  <span aria-hidden="true" className={SWATCH} style={{ background: lookupOwn(colors, unit.id) }} />
                  <span className="flex-1 font-semibold">{unit.name}</span>
                  <span>{`${lookupOwn(counts, unit.id) ?? "–"} ${text.map.people}`}</span>
                  {delta(unit.id) !== 0 && (
                    <span className="text-sm font-semibold">{`${delta(unit.id) > 0 ? "+" : "−"}${Math.abs(delta(unit.id))} ${text.map.inPreview}`}</span>
                  )}
                </li>
              ))}
            </ul>
          </section>
          {mixed.length > 0 && summary && (
            <section aria-labelledby="map-mixed" className={`${noticeClass("info")} flex flex-col gap-3`}>
              <h3 id="map-mixed" className="text-xl font-bold">
                {text.map.mixedTitle}
              </h3>
              <p>{text.map.mixedIntro}</p>
              {mixed.map((team) => {
                const name = lookupOwn(summary.teams, team.team) ?? team.team;
                return (
                  <fieldset key={team.team} className="flex flex-col gap-1">
                    <legend className="font-semibold">
                      {team.decision_required ? `${name} (${text.coverage.decisionRequired})` : name}
                    </legend>
                    {team.targets.map((target) => (
                      <label key={target} className="flex items-center gap-2">
                        <input
                          type="radio"
                          name={`team-${team.team}`}
                          checked={(lookupOwn(decisions, team.team) ?? team.decided) === target}
                          disabled={saving}
                          onChange={() => choose(team.team, target)}
                        />
                        {unitName(target)}
                      </label>
                    ))}
                  </fieldset>
                );
              })}
            </section>
          )}
          <section aria-labelledby="map-preview" className={`${cardClass()} flex flex-col gap-3`}>
            <h3 id="map-preview" className="text-xl font-bold">
              {text.map.previewTitle}
            </h3>
            <p aria-live="polite">
              {!isChanged
                ? text.map.noChanges
                : summary
                  ? `${text.coverage.membersMoved}: ${summary.summary.members_moved} · ${text.coverage.teamsMoved}: ${summary.summary.teams_moved}`
                  : failure
                    ? ""
                    : text.map.previewing}
            </p>
            {refused && (
              <p role="alert" className={noticeClass("error")}>
                {errorText(refused)}
              </p>
            )}
            {failure && failure !== refused && (
              <p role="alert" className={noticeClass("error")}>
                {errorText(failure)}
              </p>
            )}
            {saved && (
              <p role="status" className={noticeClass("success")}>
                {text.map.saved}
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              <button type="button" disabled={!canSave} onClick={save} className={buttonClass("primary", "lg")}>
                {text.map.save}
              </button>
              <button type="button" disabled={!isChanged || saving} onClick={undo} className={buttonClass("secondary", "lg")}>
                {text.map.undo}
              </button>
            </div>
          </section>
        </aside>
      </div>
      <section aria-labelledby="map-list" className={`${cardClass()} flex flex-col gap-3`}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 id="map-list" className="text-xl font-bold">
              {`${text.map.listTitle} · ${view === "state" ? text.map.stateView : text.map.capitalView}`}
            </h3>
            <p className="text-sm text-ink-muted">{text.map.listIntro}</p>
          </div>
          <label className="flex flex-col gap-1 font-semibold">
            {text.map.searchLabel}
            <input type="search" value={term} onChange={(event) => setTerm(event.target.value)} className={fieldClass()} />
          </label>
        </div>
        {rows.length === 0 && <p>{text.map.noMatch}</p>}
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-2">
          {rows.map((place) => {
            const value = valueOf(place.code);
            const isCapital = view === "state" && place.code === capital.code;
            return (
              <li key={place.code} className="flex items-center gap-2 rounded-control border border-line p-2">
                <span aria-hidden="true" className={SWATCH} style={{ background: lookupOwn(colors, value) }} />
                <span className="min-w-0 flex-1 font-semibold">{place.name}</span>
                {isCapital && (
                  <button type="button" onClick={() => setView("capital")} className={buttonClass("secondary", "md")}>
                    {text.map.splitCapital}
                  </button>
                )}
                <select
                  aria-label={place.name}
                  value={value}
                  disabled={saving}
                  onChange={(event) => pick(place.code, event.target.value)}
                  className={fieldClass()}
                >
                  <option value="">{text.map.noRegion}</option>
                  {value === SPLIT_VALUE && (
                    <option value={SPLIT_VALUE} disabled>
                      {text.map.split}
                    </option>
                  )}
                  {regions.map((region) => (
                    <option key={region.id} value={region.id}>
                      {region.name}
                    </option>
                  ))}
                </select>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
