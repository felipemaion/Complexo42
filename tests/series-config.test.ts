// Séries da casa (#605, ADR 0029): as chaves ficam no banco (que barra a chamada direta) e na `config/` (que monta a tela).
// As listas precisam ser iguais.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { instance } from "../config/instance";

const sql = () => readFileSync(new URL("../supabase/migrations/20261224300000_series_da_casa.sql", import.meta.url), "utf8");

/** Os itens do primeiro `array['a', 'b']` a partir de `marker`. */
function sqlArray(marker: string): string[] {
  const text = sql();
  const start = text.indexOf(marker);
  expect(start, marker).toBeGreaterThanOrEqual(0);
  const found = /array\[([^\]]*)\]/.exec(text.slice(start));
  return [...(found?.[1] ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1] ?? "");
}

describe("séries: config espelha o banco", () => {
  it("as séries são as mesmas, na mesma ordem", () => {
    expect(instance.series.levels.map((l) => l.key)).toEqual(sqlArray("create function app.series_levels()"));
  });

  it("as casas com séries são as mesmas, e existem na config", () => {
    expect(instance.series.houses).toEqual(sqlArray("create function app.series_houses()"));
    for (const house of instance.series.houses) expect(instance.houses.map((h) => h.id)).toContain(house);
  });

  it("os motivos são os mesmos", () => {
    expect(Object.keys(instance.series.reasons)).toEqual(sqlArray("create function app.series_reasons()"));
  });
});

// Sem banco local, a lista de eventos recriada pode sair incompleta: ela tem de conter a da migration anterior.
describe("séries: a lista de eventos do audit_log", () => {
  const events = (text: string) => {
    const start = text.indexOf("alter table public.audit_log add constraint audit_log_event_check");
    return new Set([...text.slice(start, text.indexOf("\n));", start)).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]));
  };

  it("mantém todos os eventos anteriores e acrescenta só series_changed", () => {
    const before = events(readFileSync(new URL("../supabase/migrations/20261223260000_cadastro_fora_do_periodo.sql", import.meta.url), "utf8"));
    expect(events(sql())).toEqual(new Set([...before, "series_changed"]));
  });
});

describe("trilha da série inicial: config espelha o banco", () => {
  const trail = readFileSync(new URL("../supabase/migrations/20261224400000_trilha_serie_d.sql", import.meta.url), "utf8");
  const list = (name: string) => {
    const found = new RegExp(`create function app\\.${name}\\(\\)[\\s\\S]*?array\\[([^\\]]*)\\]`).exec(trail);
    return [...(found?.[1] ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1]);
  };

  it.each([
    ["series_columns", Object.keys(instance.series.trail.columns)],
    ["series_profile_reasons", Object.keys(instance.series.trail.profileReasons)],
    ["series_item_return_reasons", Object.keys(instance.series.trail.returnReasons)],
  ])("%s", (name, keys) => {
    expect(list(name)).toEqual(keys);
  });

  it("a lista de eventos mantém os da migration das séries e acrescenta só a leitura da trilha", () => {
    const events = (text: string) => {
      const start = text.indexOf("alter table public.audit_log add constraint audit_log_event_check");
      return new Set([...text.slice(start, text.indexOf("\n));", start)).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]));
    };
    expect(events(trail)).toEqual(new Set([...events(sql()), "series_trail_viewed"]));
  });
});
