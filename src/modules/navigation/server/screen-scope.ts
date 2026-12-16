// O recorte de uma tela de comando (#661), no servidor: o escopo pedido, se for da pessoa, e as unidades dele.
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";

const rows = z.array(z.object({ id: z.string(), path: z.string() }));

const PAGE = 1000;
/** O `range` existe no cliente do Supabase, mas não no tipo enxuto `HouseClient`: declarado só para esta leitura. */
type PagedUnits = {
  from(table: "units"): { select(columns: string): { order(column: string, options: { ascending: boolean }): { range(from: number, to: number): PromiseLike<{ data: unknown; error: unknown }> } } };
};

/**
 * O PostgREST corta cada resposta em `max_rows` sem avisar: lê por páginas até vir uma vazia, avançando pelo que chegou
 * (vale mesmo se o servidor cortar abaixo de `PAGE`).
 */
async function readUnitPaths(client: HouseClient): Promise<z.infer<typeof rows> | null> {
  const all: z.infer<typeof rows> = [];
  for (;;) {
    const { data, error } = await (client as unknown as PagedUnits).from("units").select("id,path").order("id", { ascending: true }).range(all.length, all.length + PAGE - 1);
    const page = error ? null : rows.safeParse(data);
    if (!page?.success) return null;
    if (page.data.length === 0) return all;
    all.push(...page.data);
  }
}

/** A unidade e todas as de baixo. Falha em qualquer página: vazio, para não mostrar um recorte faltando pedaço. */
export async function readSubtreeUnitIds(client: HouseClient, unitId: string): Promise<Set<string>> {
  const units = await readUnitPaths(client);
  const root = units?.find((unit) => unit.id === unitId)?.path;
  if (!units || root === undefined) return new Set();
  return new Set(units.filter((unit) => unit.path === root || unit.path.startsWith(`${root}.`)).map((unit) => unit.id));
}
