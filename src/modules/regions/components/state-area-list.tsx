"use client";
// Lista das áreas do mapa do estado (#541): a mesma divisão do mapa, em seções por região. Cada município é um chip com
// o mesmo gesto do mapa (o pincel), a busca é uma só, e o lote move vários de uma vez. No celular é a tela principal.
// Só apresentação e eventos: a pintura e o pedido ficam no editor e em `domain/`, e quem decide é o banco (R15).
import { useState, type KeyboardEvent } from "react";
import { areaSections, filterAreas, NO_REGION_SECTION, SPLIT_SECTION } from "../domain/area-list";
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
  /** A contagem da prévia de cada seção e a variação desde a base; "Sem região" usa a do estado. */
  people: (section: string) => { count: number | undefined; delta: number };
  term: string;
  onTerm: (term: string) => void;
  isLocked: boolean;
  text: MapText;
  on: Readonly<{
    municipality: (code: number) => void;
    district: (code: number) => void;
    move: (codes: readonly number[], target: Brush) => void;
  }>;
}>;

const SWATCH = "inline-block h-3.5 w-3.5 shrink-0 rounded-full border border-line";
const CHIP = "inline-flex min-h-target items-center gap-2 rounded-full border-2 px-3 py-1 text-base disabled:opacity-60";
const fill = (text: string, count: number | string) => text.replace("{count}", String(count));

export function StateAreaList({ regions, municipalities, capital, paint, brush, colors, people, term, onTerm, isLocked, text, on }: Props) {
  const [opened, setOpened] = useState<Readonly<Record<string, boolean>>>({});
  const [isSelecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [target, setTarget] = useState("");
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

  // Enter na busca: o primeiro município achado, na ordem da tela; sem município, o primeiro distrito.
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || !isSearching || isLocked) return;
    event.preventDefault();
    const first = sections.flatMap((section) => section.places).find((place) => found.includes(place));
    if (first) return on.municipality(first.code);
    const district = foundDistricts[0];
    if (district) on.district(district.code);
  };
  const toggleSelected = (code: number) => {
    const next = new Set(selected);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    setSelected(next);
  };
  const move = () => {
    on.move([...selected], target === "" ? null : target);
    setSelected(new Set());
  };
  const toggleSelecting = () => {
    setTarget(brush ?? "");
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
            <label className="flex items-center gap-2">
              {text.moveTo}
              <select value={target} onChange={(event) => setTarget(event.target.value)} className={fieldClass()}>
                <option value="">{text.noRegion}</option>
                {regions.map((region) => (
                  <option key={region.id} value={region.id}>
                    {region.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" disabled={selected.size === 0 || isLocked} onClick={move} className={buttonClass("primary", "md")}>
              {text.move}
            </button>
          </>
        )}
      </div>
      <div className="flex flex-col gap-2 lg:max-h-[70vh] lg:overflow-auto">
        {sections.map((section) => {
          const { count, delta } = people(section.id);
          const listId = `map-list-${section.id}`;
          return (
            <div key={section.id} className="flex flex-col rounded-card border border-line">
              <button
                type="button"
                aria-expanded={isOpen(section.id)}
                aria-controls={listId}
                onClick={() => setOpened({ ...opened, [section.id]: !isOpen(section.id) })}
                className="flex min-h-target flex-wrap items-center gap-x-3 gap-y-1 p-3 text-left"
              >
                <span aria-hidden="true" className={SWATCH} style={{ background: lookupOwn(colors, section.id) }} />
                <span className="flex-1 font-semibold">{sectionName(section.id)}</span>
                <span className="w-full text-sm text-ink-muted">
                  {fill(text.municipalities, section.places.length)}
                  {section.id !== SPLIT_SECTION && ` · ${fill(text.people, count ?? "–")}`}
                  {delta !== 0 && ` (${delta > 0 ? "+" : "−"}${Math.abs(delta)} ${text.inPreview})`}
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
