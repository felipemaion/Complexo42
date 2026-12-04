// A busca de pessoas chega por POST (#420): o nome ou e-mail digitado é dado pessoal e não vai para a URL (log de acesso,
// histórico, Referer). Os filtros saem pelo mesmo crivo da URL; o termo e a página da busca por nome ficam à parte.
import { parseSearchParams, type SearchFilters } from "./search-params";

export type SearchForm = { filters: SearchFilters; q?: string; page: number; current: string; rest: string[]; total: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Quantos ids o formulário do "ver mais" carrega: 500 cobrem 25 páginas em cerca de 18 KB, leve no celular. */
export const maxCarriedIds = 500;

/** Os ids das páginas seguintes (`resto`, separados por vírgula): qualquer coisa estranha descarta a lista inteira. */
function carried(raw: string | undefined): string[] {
  const ids = raw ? raw.split(",") : [];
  return ids.length <= maxCarriedIds && ids.every((id) => UUID.test(id)) ? ids : [];
}

const count = (raw: string | undefined): number => (raw !== undefined && /^\d{1,7}$/.test(raw) ? Number(raw) : 0);

const text = (data: FormData, key: string): string[] => data.getAll(key).filter((v): v is string => typeof v === "string");

export function parseSearchForm(data: FormData): SearchForm {
  const raw = Object.fromEntries(["h", "modo", "uf", "mun", "equipe", "sem", "t"].map((key) => [key, text(data, key)]));
  const { after, ...filters } = parseSearchParams(raw);
  void after;
  const q = text(data, "q")[0]?.trim();
  const page = text(data, "pag")[0];
  return { filters, ...(q && { q }), page: page !== undefined && /^\d{1,5}$/.test(page) ? Math.max(1, Number(page)) : 1, current: text(data, "atual")[0] ?? "", rest: carried(text(data, "resto")[0]), total: count(text(data, "total")[0]) };
}
