import { expect, test } from "@playwright/test";

// #540, PR 3: as páginas de conta mudaram para /conta. O endereço antigo (link salvo, e-mail antigo) leva ao novo
// com redirecionamento permanente (308), mantendo a busca. Vem do next.config.ts, antes do proxy: vale sem sessão.
const MOVED: ReadonlyArray<readonly [string, string]> = [
  ["/perfil", "/conta/dados"],
  ["/perfil/contato", "/conta/contato"],
  ["/perfil/habilidades", "/conta/habilidades"],
  ["/senha", "/conta/senha"],
  ["/excluir-conta", "/conta/excluir"],
];

for (const [from, to] of MOVED) {
  test(`${from} redireciona para ${to} (308), com a busca`, async ({ request }) => {
    const response = await request.get(`${from}?s=saved`, { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    const location = new URL(response.headers().location ?? "", "http://origem.invalid");
    expect(`${location.pathname}${location.search}`).toBe(`${to}?s=saved`);
  });
}

test("/termo continua sendo o portão do termo, sem redirecionamento", async ({ request }) => {
  const response = await request.get("/termo", { maxRedirects: 0 });
  expect(response.status()).not.toBe(308);
});
