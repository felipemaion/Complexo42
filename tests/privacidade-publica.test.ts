// B2 (UX 16/12): quem entrega o e-mail pode ler antes como os dados são usados. A página pública mostra o termo vigente,
// sem texto novo e sem a introdução do aceite (que fala de uma caixa que ali não existe).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { consentTerm } from "@config/consent";
import { isPublicPath, PRIVACY_PATH } from "@/server/auth/routes";
import PrivacyPage, { metadata } from "@/app/privacidade/page";

describe("página pública de privacidade", () => {
  const html = renderToStaticMarkup(createElement(PrivacyPage));

  it("abre sem login", () => {
    expect(PRIVACY_PATH).toBe("/privacidade");
    expect(isPublicPath(PRIVACY_PATH)).toBe(true);
    expect(isPublicPath(`${PRIVACY_PATH}/`)).toBe(true);
    expect(isPublicPath(`${PRIVACY_PATH}-x`)).toBe(false);
  });

  it("mostra o termo vigente inteiro, sem a introdução do aceite", () => {
    expect(html).toContain(`data-version="${consentTerm.version}"`);
    for (const section of consentTerm.sections) expect(html).toContain(section.heading);
    expect(html).not.toContain("marque a caixa");
    expect(html).not.toContain("<input");
  });

  // Regra da própria página, não só a do layout: ela vale mesmo quando o site passar a ser indexado (#7).
  it("fica fora dos buscadores até o jurídico validar o termo", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("volta para Entrar", () => {
    expect(html).toContain('href="/entrar"');
  });
});
