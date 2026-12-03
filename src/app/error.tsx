"use client";
// Página de erro de qualquer tela abaixo do layout raiz (#429). Em produção o Next entrega ao navegador só o `digest`.
import { errorPage } from "@config/error-page";
import { ErrorScreen } from "@/modules/ui/components/error-screen";
import { HOME_PATH } from "@/server/auth/routes";

export default function ErrorPage({ error, retry }: Readonly<{ error: Error & { digest?: string }; retry: () => void }>) {
  return <ErrorScreen text={errorPage} digest={error.digest} homeHref={HOME_PATH} onRetry={retry} />;
}
