import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";

// #540, PR 3: as rotas antigas da conta levam às novas com 308 (permanent), e só elas: `/perfil` casa exato, sem
// levar junto as páginas que ainda moram abaixo dele.
describe("redirecionamentos da conta (next.config.ts)", () => {
  it("cada rota antiga vai à nova, permanente", async () => {
    const redirects = (await nextConfig.redirects?.()) ?? [];
    expect(redirects.map(({ source, destination, permanent }) => ({ source, destination, permanent }))).toEqual([
      { source: "/perfil", destination: "/conta/dados", permanent: true },
      { source: "/perfil/contato", destination: "/conta/contato", permanent: true },
      { source: "/perfil/habilidades", destination: "/conta/habilidades", permanent: true },
      { source: "/senha", destination: "/conta/senha", permanent: true },
      { source: "/excluir-conta", destination: "/conta/excluir", permanent: true },
    ]);
  });
});
