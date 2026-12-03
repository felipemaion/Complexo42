// A busca de pessoas chega por POST (#420): o nome ou e-mail digitado é dado pessoal e não vai para a URL (log de acesso,
// histórico, Referer). Os filtros saem pelo mesmo crivo da URL; o termo e a página da busca por nome ficam à parte.
import { parseSearchParams, type SearchFilters } from "./search-params";

export type SearchForm = { filters: SearchFilters; q?: string; page: number; current: string };

const text = (data: FormData, key: string): string[] => data.getAll(key).filter((v): v is string => typeof v === "string");

export function parseSearchForm(data: FormData): SearchForm {
  const raw = Object.fromEntries(["h", "modo", "uf", "mun", "equipe", "sem"].map((key) => [key, text(data, key)]));
  const { after, ...filters } = parseSearchParams(raw);
  void after;
  const q = text(data, "q")[0]?.trim();
  const page = text(data, "pag")[0];
  return { filters, ...(q && { q }), page: page !== undefined && /^\d{1,5}$/.test(page) ? Math.max(1, Number(page)) : 1, current: text(data, "atual")[0] ?? "" };
}
