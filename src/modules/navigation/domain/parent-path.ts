// Navegação de volta das páginas logadas (#205): cada página tem uma página-mãe lógica, e a
// regra é pura para valer também em quem abre a página por link direto (sem histórico). A trilha do
// cabeçalho (#540) é a cadeia de páginas-mãe.
import { lookupOwn } from "@/lib/lookup-own";

/** Página inicial de quem está logado e liberado (a raiz da árvore). */
const HOME = "/inicio";

/** Páginas que existem dentro de `(conta)`, cada uma com a mãe. `/coordenacao/casas` não é página. */
const PARENT_OF: Readonly<Record<string, string>> = {
  "/casa": HOME,
  "/tarefas": HOME,
  "/conta": HOME,
  "/conta/dados": "/conta",
  "/conta/contato": "/conta",
  "/conta/habilidades": "/conta",
  "/conta/senha": "/conta",
  "/conta/termo": "/conta",
  "/coordenacao": HOME,
  "/coordenacao/autorizados": "/coordenacao",
  "/coordenacao/bloqueio": "/coordenacao",
  "/coordenacao/espera": "/coordenacao",
  "/coordenacao/equipes": "/coordenacao",
  "/coordenacao/habilidades": "/coordenacao",
  "/coordenacao/medalhas": "/coordenacao",
  "/coordenacao/pessoas": "/coordenacao",
  "/coordenacao/casas/analise": "/coordenacao",
  "/coordenacao/casas/delegacoes": "/coordenacao",
  "/coordenacao/casas/resultados": "/coordenacao",
};

function normalize(pathname: string): string {
  const path = pathname.split(/[?#]/)[0]?.replace(/\/+$/, "") ?? "";
  return path === "" ? "/" : path;
}

/**
 * Página-mãe de `pathname`, ou `null` na página inicial. Página conhecida usa a tabela; segmento
 * dinâmico (`/coordenacao/casas/resultados/<id>`) ou página nova ainda não cadastrada sobe um
 * segmento por vez até achar uma página conhecida. Fora disso, o início.
 */
export function parentPath(pathname: string): string | null {
  const path = normalize(pathname);
  if (path === HOME) return null;
  let current = path;
  while (current !== "/") {
    const parent = lookupOwn(PARENT_OF, current);
    if (parent !== undefined) return parent;
    current = current.slice(0, current.lastIndexOf("/")) || "/";
    if (lookupOwn(PARENT_OF, current) !== undefined) return current;
  }
  return HOME;
}

/** As páginas que podem aparecer numa trilha: as conhecidas (a mãe de uma rota com id é uma delas). */
export const trailPages: readonly string[] = Object.keys(PARENT_OF);

/**
 * As páginas acima de `pathname`, da área até a página-mãe. O início fica fora (a aba Início já leva
 * lá), então página de primeiro nível não tem trilha.
 */
export function trailOf(pathname: string): string[] {
  const trail: string[] = [];
  for (let parent = parentPath(pathname); parent !== null && parent !== HOME; parent = parentPath(parent)) trail.unshift(parent);
  return trail;
}
