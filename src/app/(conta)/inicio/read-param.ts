// O aviso de "Marcar como lida" (#307) vem por `?lida=` na volta da ação. Depois de mostrado, o parâmetro sai do
// endereço: recarregar ou compartilhar o link não repete o aviso. Função pura, testada à parte.

/** O endereço sem `lida`, ou `null` se não há o que tirar. Mantém os outros parâmetros e a âncora. */
export function withoutReadParam(href: string): string | null {
  const url = new URL(href);
  if (!url.searchParams.has("lida")) return null;
  url.searchParams.delete("lida");
  return `${url.pathname}${url.search}${url.hash}`;
}
