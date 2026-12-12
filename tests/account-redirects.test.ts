import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";

// #540, PRs 3 e 3b: as rotas antigas da conta levam às novas com 308 (permanent), e só elas. Cada endereço casa
// exato: nada abaixo dele vai junto sem estar na lista.
describe("redirecionamentos da conta (next.config.ts)", () => {
  it("cada rota antiga vai à nova, permanente", async () => {
    const redirects = (await nextConfig.redirects?.()) ?? [];
    expect(redirects.map(({ source, destination, permanent }) => ({ source, destination, permanent }))).toEqual([
      { source: "/perfil", destination: "/conta/dados", permanent: true },
      { source: "/perfil/contato", destination: "/conta/contato", permanent: true },
      { source: "/perfil/habilidades", destination: "/conta/habilidades", permanent: true },
      { source: "/perfil/medalhas", destination: "/medalhas", permanent: true },
      { source: "/perfil/participacao", destination: "/participacao", permanent: true },
      { source: "/senha", destination: "/conta/senha", permanent: true },
      { source: "/excluir-conta", destination: "/conta/excluir", permanent: true },
    ]);
  });
});
