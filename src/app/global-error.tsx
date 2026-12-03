"use client";
// Falha no próprio layout raiz (#429): substitui o documento inteiro, então traz `html`, estilos e cores. Mesma tela e
// mesmos textos fixos da `error.tsx`; nada do erro além do código opaco.
import { brandColors, errorPage } from "@config/error-page";
import { ErrorScreen } from "@/modules/ui/components/error-screen";
import { HOME_PATH } from "@/server/auth/routes";
import "./globals.css";

export default function GlobalError({ error, retry }: Readonly<{ error: Error & { digest?: string }; retry: () => void }>) {
  const theme = { "--brand-primary": brandColors.primary, "--brand-secondary": brandColors.secondary } as React.CSSProperties;
  return (
    <html lang="pt-BR" style={theme}>
      <body>
        <title>{errorPage.title}</title>
        <ErrorScreen text={errorPage} digest={error.digest} homeHref={HOME_PATH} onRetry={retry} />
      </body>
    </html>
  );
}
