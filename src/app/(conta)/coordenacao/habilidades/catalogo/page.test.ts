// Peso da tela do catálogo (#405): com ~100 habilidades, repetir a lista de destinos em cada linha passava de 9 mil
// opções (3 MB) e a confirmação demorava segundos. Os destinos saem uma vez só, numa lista compartilhada.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const skills = Array.from({ length: 100 }, (_, i) => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  name: `Habilidade ${i}`,
  category: `Grupo ${i % 5}`,
  active: i !== 7,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/modules/houses", () => ({ requireCoordinationScreen: async () => ({ client: {} }) }));
vi.mock("@/modules/skills", () => ({
  listAdminCatalog: async () => skills,
  skillErrorText: (_: unknown, key?: string) => (key ? "Mesclagem inválida" : null),
  skillNameLimits: { min: 2, max: 80 },
  normalizeSkillText: (value: string) => value.toLowerCase(),
  CatalogFilter: ({ children }: { children: unknown }) => children,
}));
vi.mock("./actions", () => ({ catalogAction: async () => {} }));

const { default: SkillCatalogPage } = await import("./page");

describe("tela do catálogo", () => {
  it("lista os destinos da mesclagem uma vez só, e só as habilidades ativas", async () => {
    const html = renderToStaticMarkup(await SkillCatalogPage({ searchParams: Promise.resolve({}) }));
    expect(html).not.toContain("<select");
    expect(html.match(/<option /g)).toHaveLength(99 + 5);
    expect(html.match(/<option value="Habilidade 8"/g)).toHaveLength(1);
    expect(html).not.toContain('<option value="Habilidade 7"');
    const list = /<datalist id="([^"]+)"><option value="Habilidade 0"/.exec(html)?.[1];
    expect(list).toBeDefined();
    expect(html.split(`list="${list}"`).length - 1).toBe(100);
  });

  it("cada campo de destino tem rótulo; na recusa, o da linha aponta a mensagem de erro", async () => {
    const clean = renderToStaticMarkup(await SkillCatalogPage({ searchParams: Promise.resolve({}) }));
    expect(clean.match(/<label[^>]*>Mesclar[^<]*<input [^>]*name="destino"/g)).toHaveLength(100);
    expect(clean).not.toContain("aria-describedby");
    const refused = renderToStaticMarkup(await SkillCatalogPage({ searchParams: Promise.resolve({ erro: "merge_invalid", habilidade: skills[5]!.id }) }));
    const errorId = /<p id="([^"]+)" role="alert"/.exec(refused)?.[1];
    expect(errorId).toBeDefined();
    expect(refused.match(/aria-describedby="[^"]*"/g)).toEqual([`aria-describedby="${errorId}"`]);
    const row = refused.slice(refused.indexOf('data-name="Habilidade 5"'), refused.indexOf('data-name="Habilidade 10"'));
    expect(row).toContain(`aria-describedby="${errorId}"`);
    expect(row).toContain('aria-invalid="true"');
  });

  it("na recusa, o grupo da linha vem aberto (os outros, recolhidos), para o campo e a mensagem ficarem à vista", async () => {
    const clean = renderToStaticMarkup(await SkillCatalogPage({ searchParams: Promise.resolve({}) }));
    expect(clean).not.toMatch(/<details[^>]* open=""/);
    const refused = renderToStaticMarkup(await SkillCatalogPage({ searchParams: Promise.resolve({ erro: "merge_invalid", habilidade: skills[6]!.id }) }));
    const opened = refused.match(/<details[^>]* open=""[^>]*data-search="[^"]*"|<details[^>]*data-search="[^"]*"[^>]* open=""/g);
    expect(opened).toHaveLength(1);
    expect(opened![0]).toContain('data-search="grupo 1"');
  });
});
