"use client";
// Página de erro de qualquer tela abaixo do layout raiz (#429). Em produção o Next entrega ao navegador só o `digest`.
import { ErrorScreen } from "@/modules/ui/components/error-screen";
import { useErrorText } from "@/modules/ui/components/error-text";
import { HOME_PATH } from "@/server/auth/routes";

export default function ErrorPage({ error, retry }: Readonly<{ error: Error & { digest?: string }; retry: () => void }>) {
  const text = useErrorText();
  return text && <ErrorScreen text={text} digest={error.digest} homeHref={HOME_PATH} onRetry={retry} />;
}
