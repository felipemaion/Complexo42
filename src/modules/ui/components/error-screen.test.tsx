import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { instance } from "@config/instance";
import { ErrorScreen } from "./error-screen";

const render = (digest?: string) => renderToStaticMarkup(<ErrorScreen text={instance.errorPage} digest={digest} homeHref="/inicio" onRetry={vi.fn()} />);

describe("ErrorScreen (#429)", () => {
  it("falha qualquer: texto genérico, tentar de novo, início e o código", () => {
    const html = render("123456789");
    expect(html).toContain(instance.errorPage.generic);
    expect(html).toContain(instance.errorPage.retry);
    expect(html).toContain('href="/inicio"');
    expect(html).toContain("123456789");
    expect(html).not.toContain(instance.errorPage.timeout);
  });
  it("tempo esgotado: diz que a consulta demorou", () => expect(render("tempo-0a1b2c3d")).toContain(instance.errorPage.timeout));
  it("sem digest, sem linha de código", () => expect(render()).not.toContain(instance.errorPage.reference.replace("{code}", "")));
});
