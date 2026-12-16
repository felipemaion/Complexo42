import { describe, expect, it, vi } from "vitest";
import { chunks, ID_BATCH, MAX_PAGES, PAGE_SIZE, range, readAllPages } from "./read-pages";

/** Uma tabela atrás do PostgREST: devolve a fatia pedida, cortada em `maxRows` sem avisar. */
function table(rows: unknown[], maxRows = PAGE_SIZE) {
  const calls: [number, number][] = [];
  const page = vi.fn(async (from: number, to: number) => {
    calls.push([from, to]);
    return { data: rows.slice(from, Math.min(to + 1, from + maxRows)), error: null };
  });
  return { page, calls };
}

const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i }));

describe("readAllPages", () => {
  it("junta as páginas até vir uma vazia", async () => {
    const { page, calls } = table(many(2500));
    const { data, error } = await readAllPages(page);
    expect(error).toBeNull();
    expect(data).toHaveLength(2500);
    expect(calls).toEqual([
      [0, PAGE_SIZE - 1],
      [1000, 1000 + PAGE_SIZE - 1],
      [2000, 2000 + PAGE_SIZE - 1],
      [2500, 2500 + PAGE_SIZE - 1],
    ]);
  });

  it("avança pelo que chegou, mesmo se o servidor cortar abaixo da página", async () => {
    const { page } = table(many(2500), 300);
    const { data } = await readAllPages(page);
    expect(data).toEqual(many(2500));
  });

  it("lista vazia: uma leitura só", async () => {
    const { page } = table([]);
    expect(await readAllPages(page)).toEqual({ data: [], error: null });
    expect(page).toHaveBeenCalledTimes(1);
  });

  it("erro em qualquer página: nada, para não mostrar uma lista faltando pedaço", async () => {
    const boom = { code: "57014" };
    let n = 0;
    const page = async (from: number) => (n++ === 1 ? { data: null, error: boom } : { data: many(2500).slice(from, from + PAGE_SIZE), error: null });
    expect(await readAllPages(page)).toEqual({ data: null, error: boom });
  });

  it("servidor que nunca devolve página vazia: para no teto de voltas, com erro e sem as linhas", async () => {
    const full = many(PAGE_SIZE);
    const page = vi.fn(async () => ({ data: full, error: null }));
    const { data, error } = await readAllPages(page);
    expect(page).toHaveBeenCalledTimes(MAX_PAGES);
    expect(data).toBeNull();
    expect(error).toEqual(new Error("read_pages_too_many"));
  });

  it("no limite exato do teto, a última volta vazia ainda conta como fim", async () => {
    const { page } = table(many(PAGE_SIZE * (MAX_PAGES - 1)));
    const { data, error } = await readAllPages(page);
    expect(error).toBeNull();
    expect(data).toHaveLength(PAGE_SIZE * (MAX_PAGES - 1));
  });

  it("resposta que não é lista: erro", async () => {
    const { data, error } = await readAllPages(async () => ({ data: { id: 1 }, error: null }));
    expect(data).toBeNull();
    expect(error).toBeInstanceOf(Error);
  });
});

describe("range", () => {
  it("chama o range da consulta", async () => {
    const query = { range: vi.fn(async (from: number, to: number) => ({ data: [from, to], error: null })) };
    expect(await range(query, 0, 9)).toEqual({ data: [0, 9], error: null });
  });

  it("consulta sem range: erro, sem lançar", async () => {
    const { data, error } = await range({}, 0, 9);
    expect(data).toBeNull();
    expect(error).toBeInstanceOf(Error);
  });
});

describe("chunks", () => {
  it("lotes de ID_BATCH, o último menor; vazio sem lote", () => {
    expect(chunks(many(250)).map((lot) => lot.length)).toEqual([ID_BATCH, ID_BATCH, 50]);
    expect(chunks([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
    expect(chunks([])).toEqual([]);
  });
});
