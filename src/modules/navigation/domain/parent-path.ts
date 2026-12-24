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
  "/tarefas/troca-de-equipe": "/tarefas",
  "/mensagens": HOME,
  "/mensagens/nova": "/mensagens",
  "/medalhas": HOME,
  "/pontos": HOME,
  "/participacao": HOME,
  "/conta": HOME,
  "/conta/dados": "/conta",
  "/conta/contato": "/conta",
  "/conta/visibilidade": "/conta",
  "/conta/bloqueados": "/conta",
  "/conta/habilidades": "/conta",
  "/conta/relatos": "/conta",
  "/conta/portfolio": "/conta",
  "/conta/senha": "/conta",
  "/conta/termo": "/conta",
  "/coordenacao": HOME,
  "/coordenacao/atividades": "/coordenacao",
  "/coordenacao/autorizados": "/coordenacao",
  "/coordenacao/bloqueio": "/coordenacao",
  "/coordenacao/denuncias": "/coordenacao",
  "/coordenacao/espera": "/coordenacao",
  "/coordenacao/equipes": "/coordenacao",
  "/coordenacao/habilidades": "/coordenacao",
  "/coordenacao/mapa": "/coordenacao",
  "/coordenacao/medalhas": "/coordenacao",
  "/coordenacao/novidades": "/coordenacao",
  "/coordenacao/missoes": "/coordenacao",
  "/coordenacao/pessoas": "/coordenacao",
  "/coordenacao/remanejamentos": "/coordenacao",
  "/coordenacao/series": "/coordenacao",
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

/**
 * A trilha inteira (revisão do #550): as páginas acima e, por último, a página atual, para o leitor de tela
 * anunciar onde a pessoa está. A atual entra só se for uma página da tabela; numa rota com id (o detalhe de
 * uma equipe), o nome viria do banco, então a trilha fica só com as mães.
 */
export function pageTrail(pathname: string): { readonly parents: string[]; readonly current: string | null } {
  const path = normalize(pathname);
  return { parents: trailOf(path), current: lookupOwn(PARENT_OF, path) !== undefined ? path : null };
}
