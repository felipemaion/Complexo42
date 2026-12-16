// Submenu das coordenações (#660): quem coordena em mais de um lugar troca de escopo logo abaixo do menu
// principal. O escopo é o endereço da tela dele, e a tela confere no servidor (`screenAt`, 404 fora dos escopos
// da pessoa). Só conforto (R15). As telas de comando mostram a união dos escopos e nelas nenhum item fica ativo, salvo
// as que já recortam por `?escopo=` (#661).
import type { CoordinationScope } from "./coordination-scopes";
import { screenScopes } from "./coordination-screens";
import { SCOPED_PATHS, scopeFromParam } from "./scope-param";

const BASE = "/coordenacao";

/** `page` na própria tela do escopo, `true` nas páginas abaixo dela, `null` nas outras. */
export type ScopeNavCurrent = "page" | "true" | null;
export type ScopeNavItem = { readonly href: string; readonly title: string; readonly current: ScopeNavCurrent };
export type ScopeNav = {
  readonly items: readonly ScopeNavItem[];
  /** Tela de comando, sem escopo ativo: mostra o que a pessoa alcança em todas as coordenações. */
  readonly showingAll: boolean;
};

/** As pastas das telas de escopo: o lugar de cada coordenação (`coordinationScopes`). */
export const SCOPE_SECTIONS = ["nacional", "estadual", "regional", "monitoria", "casa"] as const;
/**
 * As pastas das telas de comando, que ainda mostram a união das coordenações (#661). Só nelas aparece "Mostrando todas":
 * no 404 da área (escopo que não é da pessoa, página que não existe) a frase não faria sentido. O teste confere que
 * esta lista e a de cima são as pastas de `src/app/(conta)/coordenacao`.
 */
export const COMMAND_SECTIONS = [
  "atividades",
  "autorizados",
  "bloqueio",
  "casas",
  "ciclos",
  "denuncias",
  "equipes",
  "espera",
  "estados",
  "habilidades",
  "mapa",
  "medalhas",
  "missoes",
  "novidades",
  "papeis",
  "participacao",
  "pessoas",
  "regioes",
] as const;
const COMMANDS: ReadonlySet<string> = new Set(COMMAND_SECTIONS);

function normalize(pathname: string): string {
  return (pathname.split(/[?#]/)[0] ?? "").replace(/\/+$/, "");
}

function currentOf(path: string, href: string): ScopeNavCurrent {
  if (path === href) return "page";
  return path.startsWith(`${href}/`) ? "true" : null;
}

/**
 * O submenu em `pathname`, ou `null` quando não aparece: com menos de duas telas de escopo, fora da Coordenação e
 * na entrada `/coordenacao`, onde o seletor já é a mesma lista.
 */
export function scopeNav(scopes: readonly CoordinationScope[] | null, pathname: string, escopo?: string | null): ScopeNav | null {
  const screens = screenScopes(scopes);
  const path = normalize(pathname);
  if (screens.length < 2 || !path.startsWith(`${BASE}/`)) return null;
  const scoped = SCOPED_PATHS.has(path) ? scopeFromParam(screens, escopo) : null;
  const items = screens.map((scope) => ({ href: scope.href, title: scope.title, current: scope.href === scoped?.href ? ("true" as const) : currentOf(path, scope.href) }));
  const section = path.slice(BASE.length + 1).split("/")[0] ?? "";
  const onCommand = items.every((item) => item.current === null) && COMMANDS.has(section);
  return { items, showingAll: onCommand };
}
