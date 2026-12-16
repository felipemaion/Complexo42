// O recorte de uma tela de comando (#661), no servidor: o escopo pedido, se for da pessoa, e as unidades dele.
import "server-only";
import { z } from "zod";
import { range, readAllPages } from "@/lib/read-pages";
import type { HouseClient } from "@/modules/houses";

const rows = z.array(z.object({ id: z.string(), path: z.string() }));

/** Por páginas (#685): o PostgREST corta cada resposta em `max_rows` sem avisar. */
async function readUnitPaths(client: HouseClient): Promise<z.infer<typeof rows> | null> {
  const { data, error } = await readAllPages((from, to) => range(client.from("units").select("id,path").order("id", { ascending: true }), from, to));
  const parsed = error ? null : rows.safeParse(data);
  return parsed?.success ? parsed.data : null;
}

/** A unidade e todas as de baixo. Falha em qualquer página: vazio, para não mostrar um recorte faltando pedaço. */
export async function readSubtreeUnitIds(client: HouseClient, unitId: string): Promise<Set<string>> {
  const units = await readUnitPaths(client);
  const root = units?.find((unit) => unit.id === unitId)?.path;
  if (!units || root === undefined) return new Set();
  return new Set(units.filter((unit) => unit.path === root || unit.path.startsWith(`${root}.`)).map((unit) => unit.id));
}
