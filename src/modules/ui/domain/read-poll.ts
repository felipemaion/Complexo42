/**
 * GET da consulta periódica. Sem seguir redirecionamento: sessão vencida não leva a lugar nenhum por trás da tela.
 * Qualquer falha é nulo, e a próxima volta tenta de novo.
 */
export async function readPoll(url: string, fetcher: typeof fetch = fetch): Promise<unknown> {
  try {
    const response = await fetcher(url, { redirect: "manual", cache: "no-store" });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}
