import type { NextConfig } from "next";

// Cabeçalhos de segurança que não dependem do conteúdo da página (#68). A CSP não fica aqui: ela
// leva um nonce novo a cada requisição e é posta pelo proxy (src/proxy.ts, src/server/csp.ts, #152).
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Anti-clickjacking: nenhuma tela do app precisa ser embutida em outro site.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // Nenhum outro site embute recurso do app por <img>/<script> sem CORS (#465, ZAP 90004). Não afeta o que o app
  // carrega de fora: o Turnstile segue com o cabeçalho da Cloudflare.
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  // A janela do app fica fora do grupo de contexto de quem a abriu (ZAP 90004-3). O Turnstile é iframe e o login com
  // Google é navegação: nenhum usa window.opener. COEP fica de fora: o Turnstile não manda CORP (security/zap-excecoes.tsv).
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // 180 dias, sem includeSubDomains nem preload: reversível se um subdomínio ficar sem HTTPS.
  { key: "Strict-Transport-Security", value: "max-age=15552000" },
] as const;

const nextConfig: NextConfig = {
  // Imagem Docker enxuta, sem node_modules completo (ADR 0009 §3, #80).
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  // Version skew (#315): o sha do commit vem do build da imagem (Dockerfile); sem ele (dev, testes) fica desligado.
  ...(process.env.GIT_SHA ? { deploymentId: process.env.GIT_SHA } : {}),
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders.map((header) => ({ ...header })) },
      // #422: a página do link mágico nunca manda mais que a origem, nem para o próprio servidor. Depois da regra geral:
      // quando duas casam, vale a última.
      { source: "/auth/confirmar", headers: [{ key: "Referrer-Policy", value: "strict-origin" }] },
    ];
  },
  // A área da conta (#540): os endereços antigos levam aos novos (308, a busca vai junto). O 308 fica no cache do
  // navegador sem prazo: nenhum destes endereços pode voltar a ser página (quem já passou por ele nunca a veria).
  async redirects() {
    return [
      { source: "/perfil", destination: "/conta/dados", permanent: true },
      { source: "/perfil/contato", destination: "/conta/contato", permanent: true },
      { source: "/perfil/habilidades", destination: "/conta/habilidades", permanent: true },
      { source: "/perfil/medalhas", destination: "/medalhas", permanent: true },
      { source: "/perfil/participacao", destination: "/participacao", permanent: true },
      { source: "/senha", destination: "/conta/senha", permanent: true },
      { source: "/excluir-conta", destination: "/conta/excluir", permanent: true },
    ];
  },
  // Foto do perfil (#308): o sharp carrega o binario da plataforma (@img/sharp-*) em tempo de execucao, e o
  // rastreio do `standalone` nao o enxerga sozinho. So as rotas de envio convertem imagem (o sharp e importado sob
  // demanda em src/server/sharp.ts), entao so elas levam o binario; a da imagem de medalha tambem (#503).
  outputFileTracingIncludes: {
    "/conta/dados/foto": ["./node_modules/sharp/**/*", "./node_modules/@img/**/*"],
    "/coordenacao/medalhas/imagem": ["./node_modules/sharp/**/*", "./node_modules/@img/**/*"],
  },
  experimental: {
    // Envio da lista de autorizados (#26): arquivo de até 1,5 MB (allowlistLimits.maxBytes)
    // mais o envelope do formulário. Vale para TODAS as server actions, inclusive as sem
    // login: por isso o mínimo que cabe a lista, não mais. O proxy de borda pode limitar o
    // tamanho por rota (docs/OPERACAO.md, #86).
    serverActions: { bodySizeLimit: "2mb" },
  },
};

export default nextConfig;
