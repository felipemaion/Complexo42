// Textos e cores das páginas de erro (#429, R17). Ficam à parte porque as fronteiras de erro rodam no navegador, e a
// `global-error` precisa deles mesmo quando o layout raiz falhou: este arquivo não pode importar nada.
export const brandColors = { primary: "#1f4e79", secondary: "#f2a900" };

/** `{code}` é o código do erro, para quem for pedir ajuda. */
export const errorPage = {
  title: "Algo deu errado",
  generic: "Não deu para carregar agora. Tente de novo em instantes.",
  timeout: "A consulta demorou demais e foi interrompida. Tente de novo em instantes.",
  retry: "Tentar de novo",
  homeLink: "Ir para o início",
  reference: "Código do erro: {code}",
};
