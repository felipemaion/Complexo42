// "Compare as casas": grade 2x2 de cartões compactos (também no celular). Escudo centralizado em cima, nome em MAIÚSCULAS
// (só CSS) e, a partir de sm, a descrição inteira; no celular ela não cabe e aparece ao selecionar (#801). O cartão selecionado leva borda grossa na cor da casa, fundo tingido e marca de
// seleção; os outros ficam neutros. "Atual" e "Sugerida" são chips pequenos na mesma linha. Só apresentação.
import type { InstanceConfig } from "@/modules/instance";
import { ShieldPicture } from "./house-shield";
import { shieldAssets } from "@/modules/instance/domain/house-shield";
import type { HouseView } from "./house-presentation";

type Props = {
  houses: readonly HouseView[];
  suggestedId?: string | undefined;
  currentId?: string | undefined;
  selectedId?: string | undefined;
  text: InstanceConfig["houseSelection"]["compare"];
  disabled: boolean;
  onSelect(houseId: string): void;
};

// Bordas e o ✓ pelos tokens de globals.css (#324): borda de campo (3:1 com o fundo) e texto sobre a cor da casa.
const neutralBorder = "var(--c-field)";
const chip = "rounded-full border border-field px-2 py-0.5 text-sm font-semibold";

export function CompareHouseGrid({ houses, suggestedId, currentId, selectedId, text, disabled, onSelect }: Readonly<Props>) {
  return (
    <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {houses.map((house) => {
        const isSelected = house.id === selectedId;
        const color = house.color;
        // Com outra casa selecionada, a atual leva uma borda leve (2 px, cor da casa esmaecida) para continuar identificável.
        const isCurrentIdle = house.id === currentId && !isSelected;
        return (
          <li key={house.id} className="flex">
            <button
              type="button"
              className="relative flex w-full flex-col items-center gap-2 rounded-card border-solid bg-surface text-center focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-focus"
              style={{
                borderWidth: isSelected ? 4 : 2,
                // A borda grossa não empurra o conteúdo: o padding compensa os 2 px a mais.
                padding: isSelected ? "14px 6px" : "16px 8px",
                borderColor: isSelected ? color : isCurrentIdle ? `color-mix(in srgb, ${color} 55%, transparent)` : neutralBorder,
                ...(isSelected && { backgroundColor: `color-mix(in srgb, ${color} 14%, transparent)` }),
              }}
              aria-pressed={isSelected}
              {...(house.id === currentId && { "aria-current": "true" as const })}
              data-testid={`compare-house-${house.id}`}
              data-suggested={house.id === suggestedId ? "true" : undefined}
              onClick={() => onSelect(house.id)}
              disabled={disabled}
            >
              {isSelected && (
                <span
                  aria-hidden="true"
                  data-testid="compare-check"
                  className="absolute right-2 top-2 flex size-6 items-center justify-center rounded-full text-sm font-bold"
                  style={{ backgroundColor: color, color: "var(--c-surface)" }}
                >
                  ✓
                </span>
              )}
              <ShieldPicture
                assets={shieldAssets(house.id)}
                // O nome vem logo abaixo, no mesmo botão: repetido no alt, o leitor de tela o diria duas vezes.
                alt=""
                size={96}
                testId="house-shield"
                fluid={{ className: "size-[72px] sm:size-[96px]", sizes: "(min-width: 640px) 96px, 72px" }}
              />
              <span className="max-w-full break-words hyphens-auto text-base font-bold uppercase sm:text-lg sm:tracking-wide">{house.name}</span>
              {(house.id === currentId || house.id === suggestedId || isSelected) && (
                <span className="flex flex-wrap items-center justify-center gap-1">
                  {house.id === currentId && <span className={chip} data-testid="current-badge"><span aria-hidden="true">{text.currentBadge}</span><span className="sr-only">{text.currentLabel}</span></span>}
                  {house.id === suggestedId && <span className={chip} data-testid="suggested-badge"><span aria-hidden="true">{text.suggestedBadge}</span><span className="sr-only">{text.suggestedLabel}</span></span>}
                  {isSelected && <span className="text-sm font-semibold">{text.selectedBadge}</span>}
                </span>
              )}
              <span className="hidden text-base font-normal sm:block">{house.description}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
