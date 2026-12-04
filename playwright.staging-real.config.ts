import { defineConfig, devices } from "@playwright/test";

// Só o e2e/staging-real.spec.ts, contra o staging DE VERDADE, depois de cada deploy (job e2e-staging do deploy.yml, #82).
// Sem trace, screenshot nem vídeo, e nenhum relatório em arquivo: o repositório é público e o endereço do staging é
// segredo, então nada daqui vira artefato. Reporter "list": só o nome do teste e o erro, com o host mascarado no log.
// Sem retry: uma falha no staging tem de aparecer, não ser repetida até passar.
const baseURL = process.env.E2E_STAGING_REAL_URL ?? "";
if (!/^https:\/\/[^/]+$/.test(baseURL)) throw new Error("E2E_STAGING_REAL_URL tem de ser a origem https:// do staging, sem caminho");

export default defineConfig({
  testDir: "./e2e",
  testMatch: "staging-real.spec.ts",
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: "list",
  use: {
    baseURL,
    locale: "pt-BR",
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
