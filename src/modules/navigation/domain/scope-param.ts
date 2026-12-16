// Recorte das telas de comando por escopo (#661): `?escopo=estadual/sp` é o endereço da tela do escopo sem o começo.
// O servidor nunca confia nele (`scopeFromParam` confere contra os escopos da pessoa) e o banco segue recortando pela
// pessoa: o parâmetro só estreita o que já seria mostrado. Regra pura, usada também no navegador (submenu e trilha).
import type { CoordinationScope } from "./coordination-scopes";
import { isScopeScreenPath, screenAt } from "./coordination-screens";

export const SCOPE_PARAM = "escopo";
const BASE = "/coordenacao/";

const MANAGED = ["national", "state", "region"] as const;
/** As telas de comando que já recortam, com os tipos de escopo que as abrem. As outras mostram a união. */
export const SCOPED_PATHS: ReadonlyMap<string, ReadonlySet<CoordinationScope["kind"]>> = new Map<string, ReadonlySet<CoordinationScope["kind"]>>([
  [`${BASE}equipes`, new Set([...MANAGED, "monitoring"])],
  [`${BASE}mapa`, new Set([...MANAGED, "monitoring"])],
  [`${BASE}espera`, new Set(MANAGED)],
  [`${BASE}pessoas`, new Set([...MANAGED, "house"])],
  [`${BASE}novidades`, new Set([...MANAGED, "house"])],
]);

export function scopeParam(scopeHref: string): string {
  return scopeHref.slice(BASE.length);
}

export function scopeHrefFromParam(value: string | null | undefined): string | null {
  if (!value || /[?#&=]/.test(value)) return null;
  const href = `${BASE}${value}`;
  return isScopeScreenPath(href) ? href : null;
}

/** `path` com os demais parâmetros e, se a tela recorta e o valor tem formato de tela, o escopo por último. */
export function scopedHref(path: string, value: string | null, params: Readonly<Record<string, string>> | string = {}): string {
  const query = new URLSearchParams(params).toString();
  // A barra fica legível no endereço; `scopeHrefFromParam` já recusou o que mudaria a consulta.
  const scope = SCOPED_PATHS.has(path) && scopeHrefFromParam(value) ? `${SCOPE_PARAM}=${encodeURI(value!)}` : "";
  const all = [query, scope].filter(Boolean).join("&");
  return all ? `${path}?${all}` : path;
}

export function scopeFromParam(scopes: readonly CoordinationScope[] | null, value: unknown): CoordinationScope | null {
  const href = typeof value === "string" ? scopeHrefFromParam(value) : null;
  return href ? screenAt(scopes, href) : null;
}

/** O escopo que recorta a tela `path`: o da própria pessoa e de um tipo que abre essa tela. */
export function scopeForPath(scopes: readonly CoordinationScope[] | null, path: string, value: unknown): CoordinationScope | null {
  const scope = scopeFromParam(scopes, value);
  return scope && SCOPED_PATHS.get(path)?.has(scope.kind) ? scope : null;
}
