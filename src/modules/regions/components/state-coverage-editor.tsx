"use client";
// Mapa do estado (#541): pinta várias regiões na mesma sessão e grava tudo de uma vez. O SVG chega pronto do servidor
// (children); aqui só se pinta pelo CSS e se trata o clique por delegação, lendo o `data-code`. A contagem vem da prévia
// do banco (`p_dry_run`), refeita com debounce a cada mudança; o Salvar só vale para o pedido da última prévia. A lista
// (`StateAreaList`) é a mesma divisão, com o mesmo pincel, e a tela principal no celular. Quem decide é o banco (R15): a tela só oferece as `targets` dele.
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, useTransition, type MouseEvent, type ReactNode } from "react";
import { applyBrush, filterAreas, mapHighlightRules, moveMunicipalities, NO_REGION_SECTION, type AreaRef } from "../domain/area-list";
import type { Place, TeamDecisions } from "../domain/coverage";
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
import { StateAreaList } from "./state-area-list";

type RegionsText = InstanceConfig["coordination"]["regions"];
export type StateCoverageText = {
  map: RegionsText["map"];
  coverage: RegionsText["coverage"];
};
type View = "state" | "capital";
/** No celular, uma coisa por vez: a lista (a principal) ou o mapa. */
type Tab = "list" | "map";

type Props = Readonly<{
  stateId: string;
  regions: readonly { id: string; name: string }[];
  municipalities: readonly Place[];
  capital: Readonly<{ code: number; districts: readonly Place[] }>;
  initial: readonly RegionCoverage[];
  /** A linha "Coordena: …" de cada região, pronta no servidor (só nomes, nunca e-mail). */
  coordinators: Readonly<Record<string, string>>;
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

export function StateCoverageEditor({ stateId, regions, municipalities, capital, initial, coordinators, version, text, actions, children }: Props) {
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
  const [tab, setTab] = useState<Tab>("list");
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
  const scope = `#${mapId}`;
  const wholeCapital = lookupOwn(colors, lookupOwn(paint, municipalityKey(capital.code)));
  const found = term.trim() === "" ? [] : filterAreas(view === "state" ? municipalities : capital.districts, term);
  const css = [
    mapFillRules(paint, colors, scope),
    mapHighlightRules(found.map((place) => place.code), scope),
    wholeCapital ? `${scope} [data-map="capital"] path{fill:${wholeCapital}}` : "",
    `${scope} [data-map="${view === "state" ? "capital" : "state"}"]{display:none}`,
  ].join("\n");
  const mixed = summary?.summary.mixed_teams ?? [];
  const failure = current && !current.ok ? current.error : null;
  // A prévia também acusa a base velha: pede a base nova ao servidor.
  useEffect(() => {
    if (failure === "outdated") router.refresh();
  }, [failure, router]);
  const errorText = (error: StateCoverageError | "stale"): string =>
    error === "stale" ? text.coverage.stale : error === "outdated" ? text.map.outdated : text.coverage.errors[error];

  const people = (section: string) => {
    const unit = section === NO_REGION_SECTION ? stateId : section;
    return lookupOwn(counts, unit);
  };
  const listActions = {
    municipality: (code: number) => change(paintMunicipality(paint, code, brush)),
    district: (code: number) => change(paintDistrict(paint, code, brush, districtCodes)),
    move: (codes: readonly number[], target: Brush) => change(moveMunicipalities(paint, codes, target)),
    apply: (area: AreaRef) => change(applyBrush(paint, area, brush, districtCodes)),
  };

  const tabClass = (value: Tab) => buttonClass(tab === value ? "primary" : "secondary", "md");
  return (
    <div className="flex flex-col gap-5">
      {/* No celular, a lista vem logo: a explicação longa e a fileira de botões do pincel ficam para o computador. */}
      <p className="max-w-prose text-lg max-lg:hidden">{text.map.intro}</p>
      <div role="group" aria-label={text.map.brushLabel} className="flex flex-wrap items-center gap-2 max-lg:hidden">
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
      </div>
      {/* No celular a lista é a tela principal e o mapa vira uma aba; no computador os dois ficam lado a lado. */}
      <div role="group" aria-label={text.map.viewLabel} className="flex gap-2 lg:hidden">
        <button type="button" aria-pressed={tab === "list"} onClick={() => setTab("list")} className={tabClass("list")}>
          {text.map.listTab}
        </button>
        <button type="button" aria-pressed={tab === "map"} onClick={() => setTab("map")} className={tabClass("map")}>
          {text.map.mapTab}
        </button>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(340px,440px)]">
        <section
          aria-label={text.map.title}
          className={`${cardClass()} min-w-0 gap-3 ${tab === "list" ? "max-lg:hidden" : ""}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {view === "capital" && (
                <>
                  <button type="button" onClick={() => setView("state")} className={buttonClass("secondary", "md")}>
                    {text.map.backToState}
                  </button>
                  <button
                    type="button"
                    onClick={() => change(paintWholeMunicipality(paint, capital.code, brush))}
                    className={buttonClass("secondary", "md")}
                  >
                    {text.map.paintCapital}
                  </button>
                </>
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
          <style>{css}</style>
          <div className="max-h-[640px] overflow-auto rounded-card bg-canvas">
            {/* O mapa é a forma rápida para quem vê; a lista ao lado é a mesma divisão, também para teclado e leitor de tela. */}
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
        <div className={`${cardClass()} min-w-0 ${tab === "map" ? "max-lg:hidden" : ""}`}>
          <StateAreaList
            regions={regions}
            municipalities={municipalities}
            capital={capital}
            paint={paint}
            brush={brush}
            colors={colors}
            people={people}
            coordinators={coordinators}
            term={term}
            onTerm={setTerm}
            isLocked={saving}
            text={text.map}
            on={listActions}
            brushPicker={
              // Barra opaca na largura do cartão (cobre o recuo dele), acima do conteúdo que rola por baixo; o rótulo fica
              // em cima e o select ocupa a largura toda, para o nome da região caber.
              <label className="sticky top-0 z-20 -mx-4 flex flex-col gap-1 border-b border-line bg-surface px-4 py-2 font-semibold shadow-card sm:-mx-8 sm:px-8 lg:hidden">
                <span className="flex items-center gap-2">
                  <span aria-hidden="true" className={SWATCH} style={{ background: lookupOwn(colors, brush ?? "") }} />
                  {text.map.brushMobileLabel}
                </span>
                <select
                  value={brush ?? ""}
                  onChange={(event) => setBrush(event.target.value === "" ? null : event.target.value)}
                  className={`${fieldClass()} w-full py-2`}
                >
                  {regions.map((region) => (
                    <option key={region.id} value={region.id}>
                      {region.name}
                    </option>
                  ))}
                  <option value="">{text.map.erase}</option>
                </select>
              </label>
            }
          />
        </div>
      </div>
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
      {/* No celular, o resumo e o Salvar ficam fixos embaixo, à vista enquanto se toca na lista. */}
      <section
        aria-labelledby="map-preview"
        className={`${cardClass()} flex flex-col gap-3 max-lg:sticky max-lg:bottom-0 max-lg:z-10 max-lg:gap-2 max-lg:p-3`}
      >
        <h3 id="map-preview" className="text-xl font-bold max-lg:sr-only">
          {text.map.previewTitle}
        </h3>
        <p aria-live="polite">
          {!isChanged
            ? text.map.noChanges
            : summary
              ? [
                  `${text.coverage.membersMoved}: ${summary.summary.members_moved}`,
                  // Ninguém volta para o estado: a linha não aparece (zero não diz nada a quem está dividindo).
                  summary.summary.members_to_state > 0 ? `${text.coverage.membersToState}: ${summary.summary.members_to_state}` : null,
                  `${text.coverage.teamsMoved}: ${summary.summary.teams_moved}`,
                ]
                  .filter((line) => line !== null)
                  .map((line) => (
                  <span key={line} className="block">
                    {line}
                  </span>
                ))
              : failure
                ? ""
                : text.map.previewing}
        </p>
        {/* As equipes que mudam, pelo nome (#536). No celular a lista rola dentro do resumo fixo, sem cobrir o mapa. */}
        {isChanged && summary && summary.summary.moved_teams.length > 0 && (
          <ul aria-label={text.coverage.teamsMoved} className="flex max-h-32 flex-col gap-1 overflow-y-auto max-lg:max-h-16">
            {summary.summary.moved_teams.map((move) => (
              <li key={move.team}>
                {`${lookupOwn(summary.teams, move.team) ?? move.team}: ${unitName(move.from)} → ${unitName(move.to)}`}
              </li>
            ))}
          </ul>
        )}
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
        <div className="grid grid-cols-2 gap-2 lg:flex lg:flex-wrap lg:gap-3">
          <button type="button" disabled={!canSave} onClick={save} className={buttonClass("primary", "lg")}>
            {text.map.save}
          </button>
          <button type="button" disabled={!isChanged || saving} onClick={undo} className={buttonClass("secondary", "lg")}>
            {text.map.undo}
          </button>
        </div>
      </section>
    </div>
  );
}
