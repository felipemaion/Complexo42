"use client";
// Lista das áreas do mapa do estado (#541): a mesma divisão do mapa, em seções por região. Cada município é um chip com
// o mesmo gesto do mapa (o pincel), a busca é uma só, e o lote move vários de uma vez. No celular é a tela principal.
// Só apresentação e eventos: a pintura e o pedido ficam no editor e em `domain/`, e quem decide é o banco (R15).
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { areaSections, filterAreas, NO_REGION_SECTION, SPLIT_SECTION, type AreaRef } from "../domain/area-list";
import type { Place } from "../domain/coverage";
import { districtKey, municipalityKey, municipalityPaint, type Brush, type Paint } from "../domain/state-coverage";
import { lookupOwn } from "@/lib/lookup-own";
import type { InstanceConfig } from "@/modules/instance";
import { buttonClass, fieldClass } from "@/modules/ui";

type MapText = InstanceConfig["coordination"]["regions"]["map"];

type Props = Readonly<{
  regions: readonly { id: string; name: string }[];
  municipalities: readonly Place[];
  capital: Readonly<{ code: number; districts: readonly Place[] }>;
  paint: Paint;
  brush: Brush;
  colors: Readonly<Record<string, string>>;
  /** Quantas pessoas a seção tem pela divisão na tela (a prévia); "Sem região" usa a do estado. O que muda fica na prévia. */
  people: (section: string) => number | undefined;
  /** A linha "Coordena: …" de cada região (pronta no servidor); "Sem região" e a dividida não têm. */
  coordinators: Readonly<Record<string, string>>;
  term: string;
  onTerm: (term: string) => void;
  isLocked: boolean;
  text: MapText;
  on: Readonly<{
    municipality: (code: number) => void;
    district: (code: number) => void;
    move: (codes: readonly number[], target: Brush) => void;
    /** O Enter da busca: aplica o pincel sem alternar (nunca tira a área). */
    apply: (area: AreaRef) => void;
  }>;
  /** O pincel do celular (um select compacto), fixo no alto, acima da busca. */
  brushPicker: ReactNode;
}>;

const SWATCH = "inline-block h-3.5 w-3.5 shrink-0 rounded-full border border-line";
/** No celular, o foco e a rolagem não param embaixo das barras fixas: o pincel no alto e a prévia embaixo. */
const STICKY_MARGIN = "max-lg:scroll-mt-28 max-lg:scroll-mb-44";
const CHIP = `inline-flex min-h-target items-center gap-2 rounded-full border-2 px-3 py-1 text-base disabled:opacity-60 ${STICKY_MARGIN}`;
const fill = (text: string, count: number | string) => text.replace("{count}", String(count));

export function StateAreaList({
  regions,
  municipalities,
  capital,
  paint,
  brush,
  colors,
  people,
  coordinators,
  term,
  onTerm,
  isLocked,
  text,
  on,
  brushPicker,
}: Props) {
  const [opened, setOpened] = useState<Readonly<Record<string, boolean>>>({});
  const [isSelecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [isCapitalOpen, setCapitalOpen] = useState(false);

  const isSearching = term.trim() !== "";
  const found = filterAreas(municipalities, term);
  // Achou a capital pelo nome: mostra todos os distritos dela; senão, só os distritos que casam com a busca.
  const isCapitalFound = found.some((place) => place.code === capital.code);
  const foundDistricts = isSearching && !isCapitalFound ? filterAreas(capital.districts, term) : capital.districts;
  const visible = new Set(found.map((place) => place.code));
  if (isSearching && foundDistricts.length > 0) visible.add(capital.code);
  const sections = areaSections({ regionIds: regions.map((region) => region.id), places: municipalities, paint })
    .map((section) => ({ ...section, places: section.places.filter((place) => visible.has(place.code)) }))
    .filter((section) => !isSearching || section.places.length > 0);
  const brushSection = brush ?? NO_REGION_SECTION;
  const isOpen = (id: string) => isSearching || (lookupOwn(opened, id) ?? id === brushSection);
  const sectionName = (id: string) =>
    id === NO_REGION_SECTION ? text.noRegion : id === SPLIT_SECTION ? text.split : (regions.find((region) => region.id === id)?.name ?? id);
  const isCapitalExpanded = isCapitalOpen || (isSearching && !isCapitalFound && foundDistricts.length > 0);

  // Enter na busca: aplica o pincel ao primeiro município achado, na ordem da tela (sem município, ao primeiro distrito),
  // e limpa a busca para o próximo nome. Nunca tira: errar o Enter não desfaz o que já estava certo.
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || !isSearching || isLocked) return;
    event.preventDefault();
    const first = sections.flatMap((section) => section.places).find((place) => found.includes(place));
    const district = foundDistricts[0];
    if (first) on.apply({ kind: "municipality", code: first.code });
    else if (district) on.apply({ kind: "district", code: district.code });
    else return;
    onTerm("");
  };
  const toggleSelected = (code: number) => {
    const next = new Set(selected);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    setSelected(next);
  };
  // O lote usa o pincel atual: um seletor só para a região, o mesmo do mapa e dos chips.
  const applyToSelected = () => {
    on.move([...selected], brush);
    setSelected(new Set());
  };
  const toggleSelecting = () => {
    setSelecting(!isSelecting);
    setSelected(new Set());
  };

  const chip = (place: Place, owner: string | undefined, onPress: () => void, isPressed: boolean) => (
    <button
      type="button"
      aria-pressed={isPressed}
      disabled={isLocked}
      onClick={onPress}
      className={`${CHIP} ${isPressed ? "border-primary-ink bg-soft font-semibold" : "border-field bg-surface"}`}
    >
      <span aria-hidden="true" className={SWATCH} style={{ background: lookupOwn(colors, owner ?? "") }} />
      {place.name}
    </button>
  );
  // Fora do lote, "pressionado" quer dizer "já está na região do pincel": tocar de novo tira, como no mapa.
  const municipalityChip = (place: Place) => {
    const state = municipalityPaint(paint, place.code);
    const owner = state.kind === "region" ? state.region : undefined;
    if (isSelecting) return chip(place, owner, () => toggleSelected(place.code), selected.has(place.code));
    return chip(place, owner, () => on.municipality(place.code), owner !== undefined && owner === brush);
  };
  const districtOwner = (code: number) => lookupOwn(paint, districtKey(code)) ?? lookupOwn(paint, municipalityKey(capital.code));
  const districtsLabel = (place: Place) => `${text.districts} · ${place.name}`;
  const capitalBlock = (place: Place) => (
    <li key={place.code} className="flex w-full flex-col gap-2 rounded-card border border-line p-2">
      <div className="flex flex-wrap items-center gap-2">
        {municipalityChip(place)}
        <button
          type="button"
          aria-expanded={isCapitalExpanded}
          onClick={() => setCapitalOpen(!isCapitalExpanded)}
          className={buttonClass("secondary", "md")}
        >
          {districtsLabel(place)}
        </button>
      </div>
      {isCapitalExpanded && !isSelecting && (
        <ul aria-label={districtsLabel(place)} className="flex flex-wrap gap-2">
          {foundDistricts.map((district) => {
            const owner = districtOwner(district.code);
            return <li key={district.code}>{chip(district, owner, () => on.district(district.code), owner !== undefined && owner === brush)}</li>;
          })}
        </ul>
      )}
    </li>
  );

  return (
    <section aria-labelledby="map-list" className="flex flex-col gap-3">
      <div>
        <h3 id="map-list" className="text-xl font-bold">
          {text.listTitle}
        </h3>
        <p className="text-sm text-ink-muted">{text.listIntro}</p>
      </div>
      {brushPicker}
      <label className="flex flex-col gap-1 font-semibold">
        {text.searchLabel}
        <input
          type="search"
          value={term}
          onChange={(event) => onTerm(event.target.value)}
          onKeyDown={onSearchKey}
          aria-describedby="map-list-hint"
          className={fieldClass()}
        />
      </label>
      <p id="map-list-hint" className="text-sm text-ink-muted">
        {text.searchHint}
      </p>
      <p aria-live="polite" className="text-sm font-semibold empty:hidden">
        {isSearching ? (sections.length === 0 ? text.noMatch : fill(text.found, found.length + (isCapitalFound ? 0 : foundDistricts.length))) : ""}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-pressed={isSelecting} onClick={toggleSelecting} className={buttonClass("secondary", "md")}>
          {isSelecting ? text.selectDone : text.selectMany}
        </button>
        {isSelecting && (
          <>
            <span aria-live="polite" className="font-semibold">
              {fill(text.selected, selected.size)}
            </span>
            <button type="button" disabled={selected.size === 0 || isLocked} onClick={applyToSelected} className={buttonClass("primary", "md")}>
              {text.apply.replace("{pincel}", () => sectionName(brushSection))}
            </button>
          </>
        )}
      </div>
      <div className="flex flex-col gap-2 lg:max-h-[70vh] lg:overflow-auto">
        {sections.map((section) => {
          const count = people(section.id);
          const listId = `map-list-${section.id}`;
          return (
            <div key={section.id} className="flex flex-col rounded-card border border-line">
              <button
                type="button"
                aria-expanded={isOpen(section.id)}
                aria-controls={listId}
                onClick={() => setOpened({ ...opened, [section.id]: !isOpen(section.id) })}
                className={`flex min-h-target flex-wrap items-center gap-x-3 gap-y-1 p-3 text-left ${STICKY_MARGIN}`}
              >
                <span aria-hidden="true" className={SWATCH} style={{ background: lookupOwn(colors, section.id) }} />
                <span className="flex-1 font-semibold">{sectionName(section.id)}</span>
                {lookupOwn(coordinators, section.id) !== undefined && (
                  <span className="w-full text-sm">{lookupOwn(coordinators, section.id)}</span>
                )}
                <span className="w-full text-sm text-ink-muted">
                  {fill(text.municipalities, section.places.length)}
                  {section.id !== SPLIT_SECTION && ` · ${fill(text.people, count ?? "–")}`}
                </span>
              </button>
              {isOpen(section.id) && (
                <ul id={listId} aria-label={sectionName(section.id)} className="flex flex-wrap gap-2 px-3 pb-3">
                  {section.places.map((place) =>
                    place.code === capital.code ? capitalBlock(place) : <li key={place.code}>{municipalityChip(place)}</li>,
                  )}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
