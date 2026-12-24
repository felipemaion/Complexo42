// Contrato do playwright.config.ts com o job "E2E com banco" (#21): a chave de serviço do
// Supabase local fica só no processo de teste, nunca no app (R6), e o app usa a mesma
// BLIND_INDEX_KEY que os testes usam para calcular o HMAC da lista de autorizados.
import { readdirSync, readFileSync } from "node:fs";
import type { PlaywrightTestConfig } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/** Sinais de quem mexe na janela de troca: a tabela ou a função, os botões da tela e a rota dela. */
const WINDOW_WRITE = /cycle_windows|set_cycle_window|setRegistrationMode|(Abrir|Fechar)( a)? janela/i;
const WINDOW_ROUTE = /coordenacao\/(casas\/janela|ciclos)/;
/** Abrem a tela da janela sem apertar nada: dispensados só pela rota, nunca se mostrarem sinal de escrita. */
const ONLY_LOOKS = ["a11y.spec.ts"];
const touchesWindow = (file: string, source: string) => WINDOW_WRITE.test(source) || (WINDOW_ROUTE.test(source) && !ONLY_LOOKS.includes(file));

describe("playwright.config.ts", () => {
  let webServerEnv: Record<string, string | undefined>;
  let projects: NonNullable<PlaywrightTestConfig["projects"]>;

  beforeAll(async () => {
    vi.stubEnv("E2E_LIVE_SERVICE_KEY", "chave-de-servico-do-teste");
    vi.stubEnv("E2E_LIVE_SERVICE_ROLE_KEY", "chave-de-servico-do-teste");
    vi.stubEnv("E2E_BLIND_INDEX_KEY", "");
    const config = (await import("../playwright.config")).default;
    const webServer = config.webServer;
    if (!webServer || Array.isArray(webServer)) throw new Error("webServer único esperado");
    webServerEnv = webServer.env ?? {};
    projects = config.projects ?? [];
  });
  afterAll(() => vi.unstubAllEnvs());

  it("tira do ambiente do app as chaves de serviço que o processo de teste recebeu", () => {
    // Valor undefined: o Playwright passa o env ao spawn, que omite a variável no processo filho.
    for (const name of ["E2E_LIVE_SERVICE_KEY", "E2E_LIVE_SERVICE_ROLE_KEY"]) {
      expect(name in webServerEnv).toBe(true);
      expect(webServerEnv[name]).toBeUndefined();
    }
    expect(Object.values(webServerEnv)).not.toContain("chave-de-servico-do-teste");
  });

  it("gera a BLIND_INDEX_KEY de teste uma vez e a compartilha com os testes", () => {
    const key = process.env.E2E_BLIND_INDEX_KEY;
    expect(Buffer.from(key ?? "", "base64")).toHaveLength(32);
    expect(webServerEnv.BLIND_INDEX_KEY).toBe(key);
    expect(webServerEnv.FIELD_ENCRYPTION_KEY).not.toBe(key);
  });

  const project = (name: string) => projects.find((p) => p.name === name)!;

  it("o seed em volume roda sozinho, depois de todo o resto (#467)", () => {
    // 2.000 perfis no banco enchem a busca dos outros specs, e um catálogo que muda no meio quebra a segunda carga.
    expect(project("volume").dependencies).toEqual(["chromium", "janela"]);
    expect(project("volume").testMatch).toBe("**/seed-{volume,profiles}-live.spec.ts");
    expect(project("chromium").testIgnore).toContain("**/seed-{volume,profiles}-live.spec.ts");
  });

  it("o detector da janela pega tabela, função, botões e rota", () => {
    for (const source of ['patch("/rest/v1/cycle_windows")', "rpc/set_cycle_window", 'setRegistrationMode(admin, "open")', 'name: "Abrir a janela"', 'name: "Fechar janela"', "name: /abrir janela/i", 'goto("/coordenacao/casas/janela")', 'goto("/coordenacao/ciclos")']) {
      expect(touchesWindow("novo.spec.ts", source), source).toBe(true);
    }
    expect(touchesWindow("a11y.spec.ts", '"/coordenacao/casas/janela"')).toBe(false);
    expect(touchesWindow("a11y.spec.ts", 'name: "Abrir a janela"')).toBe(true);
    expect(touchesWindow("novo.spec.ts", 'goto("/coordenacao/casas")')).toBe(false);
  });

  it("quem abre ou fecha a janela de troca roda um arquivo por vez (#475)", () => {
    // A janela é um estado único do banco (ADR 0016). Spec novo que mexa nela tem de entrar no projeto `janela`.
    const touches = readdirSync("e2e").filter((file) => file.endsWith(".spec.ts") && file !== "staging.spec.ts")
      .filter((file) => touchesWindow(file, readFileSync(`e2e/${file}`, "utf8")))
      .map((file) => `**/${file}`)
      .sort();
    expect(touches.length).toBeGreaterThan(0);
    expect(project("janela").testMatch).toEqual(touches);
    expect(project("janela").workers).toBe(1);
    expect(project("chromium").testIgnore).toEqual(expect.arrayContaining(touches));
    expect(projects.map((p) => p.name)).toEqual(["chromium", "janela", "volume"]);
  });
});
