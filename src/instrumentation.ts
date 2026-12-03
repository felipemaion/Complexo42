// Roda uma vez na subida do servidor Next.js (só no runtime Node).
import type { Instrumentation } from "next";

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./server/boot");
}

// Erro que chegou ao usuário (#429): o log leva o `digest` mostrado na tela, a rota pelo molde (nunca a URL, que pode ter
// dado) e o motivo só quando é um código.
export const onRequestError: Instrumentation.onRequestError = async (error, _request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const [{ log }, { errorReason, logDigest }] = await Promise.all([import("./server/log"), import("./server/db-error")]);
  log.error("request_failed", { digest: logDigest((error as { digest?: unknown }).digest), route: context.routePath, kind: context.routeType, reason: errorReason(error) });
};
