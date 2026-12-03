import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { errorPage } from "@config/error-page";
import { instance } from "@config/instance";
import GlobalError from "./global-error";

describe("global-error (#429): falha no layout raiz", () => {
  it("documento próprio com os textos fixos e o código, sem a mensagem nem a pilha do erro", () => {
    const error = Object.assign(new Error("role_grants_read_failed: joana@exemplo.org"), { digest: "123456789" });
    const html = renderToStaticMarkup(<GlobalError error={error} retry={vi.fn()} />);
    expect(html).toContain('<html lang="pt-BR"');
    for (const text of [errorPage.title, errorPage.generic, errorPage.retry, errorPage.homeLink, "123456789"]) expect(html).toContain(text);
    expect(html).not.toContain("joana");
    expect(html).not.toContain("role_grants");
  });
  it("é o mesmo texto da instância", () => expect(instance.errorPage).toEqual(errorPage));
});
