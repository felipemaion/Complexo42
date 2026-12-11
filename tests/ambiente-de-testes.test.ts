// Ambiente de testes (#82): com AMBIENTE_DE_TESTES=1 toda página leva a faixa de aviso, nenhum buscador
// indexa (X-Robots-Tag e robots.txt) e o resto não muda. Sem a variável (produção), nada disso aparece.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { instance } from "@config/instance";
import RootLayout from "@/app/layout";
import { proxy } from "@/proxy";

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
// O next/font só funciona no build do Next: aqui, cada fonte vira só o nome da variável CSS.
vi.mock("next/font/google", () => ({ Atkinson_Hyperlegible_Next: (options: { variable: string }) => ({ variable: options.variable }) }));
vi.mock("next/font/local", () => ({ default: (options: { variable: string }) => ({ variable: options.variable }) }));

const read = (...path: string[]) => readFileSync(join(process.cwd(), ...path), "utf8");
const render = async () => renderToStaticMarkup(await RootLayout({ children: createElement("main", null, "conteúdo") }));
const get = (path: string) => proxy(new NextRequest(`http://127.0.0.1${path}`));

afterEach(() => vi.unstubAllEnvs());

describe("ambiente de testes (AMBIENTE_DE_TESTES=1)", () => {
  it("o layout raiz mostra a faixa antes do conteúdo", async () => {
    vi.stubEnv("AMBIENTE_DE_TESTES", "1");

    const html = await render();

    expect(instance.testEnvironment.banner).toBe("AMBIENTE DE TESTES — dados fictícios");
    expect(html).toContain(instance.testEnvironment.banner);
    expect(html.indexOf(instance.testEnvironment.banner)).toBeLessThan(html.indexOf("conteúdo"));
    expect(html).toContain(`aria-label="${instance.testEnvironment.label}"`);
    // Atributo estável que o check-headers do deploy procura: não depende do texto nem do rótulo.
    expect(html).toMatch(/<aside [^>]*data-ambiente="testes"/);
  });

  it.each(["/entrar", "/inicio", "/espera", "/foto/qualquer", "/robots.txt"])("%s leva X-Robots-Tag", async (path) => {
    vi.stubEnv("AMBIENTE_DE_TESTES", "1");

    const response = await get(path);

    expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it("/robots.txt proíbe tudo, sem pedir login", async () => {
    vi.stubEnv("AMBIENTE_DE_TESTES", "1");

    const response = await get("/robots.txt");

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(await response.text()).toBe("User-agent: *\nDisallow: /\n");
  });
});

describe("fora do ambiente de testes", () => {
  // Só "1" liga: qualquer outro valor é produção.
  it.each(["", "0", "false"])("AMBIENTE_DE_TESTES=%j não mostra faixa, nem põe cabeçalho, nem responde o robots.txt", async (value) => {
    vi.stubEnv("AMBIENTE_DE_TESTES", value);

    const html = await render();
    const page = await get("/entrar");
    const robots = await get("/robots.txt");

    expect(html).not.toContain(instance.testEnvironment.banner);
    expect(html).not.toContain("data-ambiente");
    expect(page.headers.get("X-Robots-Tag")).toBeNull();
    expect(robots.headers.get("X-Robots-Tag")).toBeNull();
    expect(await robots.text()).not.toContain("Disallow");
  });
});

describe("a variável chega ao container", () => {
  it("o compose do app a repassa, vazia por padrão, e o env.example a documenta vazia", () => {
    expect(read("deploy", "docker-compose.app.yml")).toMatch(/^\s+AMBIENTE_DE_TESTES: \$\{AMBIENTE_DE_TESTES:-\}$/m);
    expect(read("deploy", "env.example")).toMatch(/^AMBIENTE_DE_TESTES=$/m);
  });

  it("o staging de mentira do CI a liga, como o staging de verdade", () => {
    expect(read("scripts", "staging-ci.sh")).toMatch(/^\s+define AMBIENTE_DE_TESTES 1$/m);
  });
});
