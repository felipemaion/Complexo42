import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { instance } from "@config/instance";

const state = { visibility: null as { skills: string; portfolio: string } | null };
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u1" }, client: {} }) }));
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => ({}) }));
vi.mock("@/modules/public-profile", async () => ({
  ...(await vi.importActual<object>("@/modules/public-profile/domain/item-visibility")),
  readOwnItemVisibility: async () => state.visibility,
}));
vi.mock("./actions", () => ({ setItemVisibilityAction: "/gravar" }));

const { default: Page } = await import("./page");
const render = async (params: Record<string, string> = {}) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }));
const text = instance.publicProfile.visibility;

beforeEach(() => {
  state.visibility = { skills: "none", portfolio: "members" };
});

describe("Quem vê meu perfil (#305)", () => {
  it("mostra os três públicos para cada item, com o atual marcado e explicado", async () => {
    const html = await render();
    expect(html.match(/name="publico"/g)).toHaveLength(6);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(2);
    expect(html).toContain(text.explain.none);
    expect(html).toContain(text.explain.members);
    expect(html).not.toContain(text.explain.team_house);
  });

  it("falha na leitura avisa, sem mostrar uma escolha que pode estar errada", async () => {
    state.visibility = null;
    const html = await render();
    expect(html).toContain(text.loadFailed);
    expect(html).not.toContain("aria-pressed");
  });

  it("diz se salvou ou não", async () => {
    expect(await render({ escolha: "salva" })).toContain(text.saved);
    expect(await render({ escolha: "erro" })).toContain(text.failed);
  });
});
