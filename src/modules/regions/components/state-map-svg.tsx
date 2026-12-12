// Mapa do estado (#541), desenhado no servidor: os caminhos do IBGE vão prontos no HTML, com `data-code`, e nunca
// entram no pacote do navegador. O editor (cliente) só pinta pelo CSS e lê o `data-code` do clique, por delegação.
// O import é dinâmico para o desenho só carregar nesta rota. O mapa do Brasil (`/coordenacao/estados`) segue o mesmo
// caminho, com a sigla da UF no `data-code`.
import type { ReactNode } from "react";
import { lookupOwn } from "@/lib/lookup-own";

type Shape = { viewBox: string; areas: readonly { code: number | string; d: string }[] };
type StateShapes = { state: Shape; capital: Shape };

/** O desenho de cada estado que tem mapa (gerado por `npm run map:generate`). */
const STATE_SHAPES: Readonly<Record<string, () => Promise<StateShapes>>> = {
  SP: async () => {
    const { spStateMap, spDistrictsMap } = await import("@/modules/member-map");
    return { state: spStateMap, capital: spDistrictsMap };
  },
};

function MapLayer({ shape, layer }: Readonly<{ shape: Shape; layer: "state" | "capital" | "brazil" }>): ReactNode {
  return (
    <svg
      viewBox={shape.viewBox}
      data-map={layer}
      aria-hidden="true"
      className="block h-auto w-full [&_path]:cursor-pointer [&_path]:fill-soft [&_path]:stroke-line [&_path]:[stroke-width:0.5] [&_path:hover]:opacity-75"
    >
      {shape.areas.map((area) => (
        <path key={area.code} data-code={area.code} d={area.d} vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
}

/** Os dois desenhos do estado: os municípios e os distritos da capital. O editor mostra um de cada vez. */
export async function StateMapSvg({ uf }: Readonly<{ uf: string }>): Promise<ReactNode> {
  const load = lookupOwn(STATE_SHAPES, uf);
  if (!load) return null;
  const shapes = await load();
  return (
    <>
      <MapLayer shape={shapes.state} layer="state" />
      <MapLayer shape={shapes.capital} layer="capital" />
    </>
  );
}

/** Os 27 estados, cada um com a sigla da UF no `data-code`. */
export async function BrazilMapSvg(): Promise<ReactNode> {
  const { brazilStatesMap } = await import("@/modules/member-map");
  return <MapLayer shape={brazilStatesMap} layer="brazil" />;
}
