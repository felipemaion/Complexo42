import { describe, expect, it, vi } from "vitest";
import { addPortfolioItem, listPortfolio, removePortfolioItem, type PortfolioClient } from "./portfolio";

const user = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const deps = { log, encrypt: async (v: string) => `enc:${v}`, decrypt: async (v: string) => v.slice(4) };
const item = { title: "Vídeo", url: "https://youtu.be/dQw4w9WgXcQ", kind: "video" as const };
const row = (position: number, url = item.url) => ({ id: user, url_enc: `enc:${url}`, kind: "video", title: "t", position });

function client(rows: unknown[], write: { data?: unknown; error?: { code: string } } = {}) {
  const inserted: unknown[] = [];
  const result = Promise.resolve({ data: write.data ?? null, error: write.error ?? null });
  const fake: PortfolioClient = {
    from: () => ({
      select: () => ({ eq: () => ({ order: () => Promise.resolve({ data: rows, error: null }) }) }),
      insert: (r) => (inserted.push(r), result),
      delete: () => ({ eq: () => ({ eq: () => ({ select: () => result }) }) }),
    }),
  };
  return { fake, inserted };
}

describe("portfólio no servidor", () => {
  it("grava o link cifrado, na primeira posição livre", async () => {
    const { fake, inserted } = client([row(1), row(3)]);
    expect(await addPortfolioItem(fake, user, item, deps)).toBe("done");
    expect(inserted[0]).toMatchObject({ profile_id: user, position: 2, url_enc: `enc:${item.url}` });
  });

  it("4º item → limite, sem gravar", async () => {
    const { fake, inserted } = client([row(1), row(2), row(3)]);
    expect(await addPortfolioItem(fake, user, item, deps)).toBe("limit");
    expect(inserted).toHaveLength(0);
  });

  it("link guardado que não passa na validação não vira link nem prévia", async () => {
    const [listed] = (await listPortfolio(client([row(1, "javascript:alert(1)")]).fake, user, deps)) ?? [];
    expect(listed?.view).toBeNull();
  });

  it("apagar o que não é seu (nenhuma linha) → não", async () => {
    expect(await removePortfolioItem(client([], { data: [{ id: user }] }).fake, user, user, deps)).toBe(true);
    expect(await removePortfolioItem(client([], { data: [] }).fake, user, user, deps)).toBe(false);
    expect(await removePortfolioItem(client([]).fake, user, "x", deps)).toBe(false);
  });
});
