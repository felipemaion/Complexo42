import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { connection } from "next/server";
import { instance } from "@config/instance";
import { isTestEnvironment } from "@/server/test-environment";
import "./globals.css";

// Fontes do tema Cinema (#540), licença OFL, grátis, versionadas no repositório: o build não depende do
// Google Fonts e o navegador não chama o Google (CSP).
// Atkinson Hyperlegible Next variável (peso 200–800), só o recorte "latin" do Google Fonts, que já tem tudo
// do português (ã, ç, õ, é…); licença em fonts/OFL-Atkinson.txt.
const bodyFont = localFont({ src: "./fonts/atkinson-corpo.woff2", variable: "--font-body", display: "swap", weight: "200 800" });
// Archivo só nos títulos em caixa alta, peso 700–900 e largura 62–90%: o arquivo leva só esse recorte
// (18 KB em vez de 88 KB; licença em fonts/OFL-Archivo.txt).
const titleFont = localFont({
  src: "./fonts/archivo-titulos.woff2",
  variable: "--font-title",
  display: "swap",
  weight: "700 900",
  declarations: [{ prop: "font-stretch", value: "62% 90%" }],
});

// Nome, cores e textos da instância vêm de config/ (R17, ADR 0005).
export const metadata: Metadata = {
  title: { default: instance.name, template: `%s · ${instance.shortName}` },
  applicationName: instance.shortName,
  robots: { index: false, follow: false },
};

// colorScheme "dark": o navegador já pinta a tela escura antes do CSS chegar (sem clarão branco).
export const viewport: Viewport = { themeColor: instance.colors.primary, colorScheme: "dark" };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // CSP com nonce (#152): toda página é montada na hora. Página pronta no build não recebe o nonce da
  // requisição, e a CSP bloquearia os scripts dela (https://nextjs.org/docs/app/guides/content-security-policy).
  await connection();
  const theme = {
    "--brand-primary": instance.colors.primary,
    "--brand-secondary": instance.colors.secondary,
  } as React.CSSProperties;
  return (
    <html lang="pt-BR" style={theme} className={`${bodyFont.variable} ${titleFont.variable}`}>
      {/* Fundo, texto e fonte vêm dos tokens de globals.css (#324). */}
      <body>
        {isTestEnvironment() && (
          <aside aria-label={instance.testEnvironment.label} data-ambiente="testes" className="border-b border-line bg-warning-soft px-4 py-2 text-center text-sm font-semibold text-warning">
            {instance.testEnvironment.banner}
          </aside>
        )}
        {children}
      </body>
    </html>
  );
}
