import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Memória do app sob carga (#500). A causa medida: o `fetch` do Next deduplicava os GETs do Supabase e prendia as chaves
// (com o JWT de quem chamou) e cópias das respostas (src/server/auth/client.ts tem a correção, com teste). A medição de
// verdade precisa de volume e roda à mão (scripts/heap-check.sh); no CI, o "Staging de mentira" põe 25 conexões numa
// página logada e confere que o app não reiniciou. Aqui, que essas guardas não somem.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("guardas de memória do app (#500)", () => {
  it("o staging de mentira põe carga numa página logada e confere que o app não reiniciou nem foi morto por memória", () => {
    expect(read("e2e/staging.spec.ts")).toMatch(/loadBurst\(coordinator, "\/inicio", 25, 30_000\)/);
    const script = read("scripts/staging-ci.sh");
    expect(script).toMatch(/RestartCount\}\} \{\{\.State\.OOMKilled/);
    expect(script).toContain('[ "$estado" = "0 false" ]');
  });

  it("o heap-check reprova vazamento E heap alto depois do GC, com a sonda só no teste local", () => {
    const check = read("scripts/heap-check.sh");
    expect(check).toMatch(/TETO_MB=\$\{TETO_MB:-155\}/);
    expect(check).toMatch(/FOLGA_MB=\$\{FOLGA_MB:-30\}/);
    expect(check).toContain("--expose-gc");
    expect(check).toContain("heap-probe.mjs");
    // O cookie (a sessão) só por arquivo, nunca na linha de comando; carga sem dependência baixada na hora.
    expect(check).toContain("-H @\"$CABECALHO\"");
    expect(check).not.toMatch(/npx|\$cookie/);
    expect(check).toContain("scripts/heap-load.mjs");
    // A sonda não entra na imagem nem no compose do servidor.
    expect(read("deploy/docker-compose.app.yml")).not.toContain("heap-probe");
    expect(read("Dockerfile")).not.toContain("heap-probe");
  });
});
