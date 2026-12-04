import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Plano de capacidade (#43, docs/TESTES.md §5): a tabela "O servidor hoje" cita o limite de memória e de CPU de cada
// serviço. Se o compose mudar e a doc não, a estimativa de "até quantos usuários" passa a mentir; este teste pega isso.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const compose = read("deploy/docker-compose.supabase.yml") + "\n" + read("deploy/docker-compose.app.yml");
const doc = read("docs/TESTES.md");

/** `mem_limit` (em MB) e `cpus` do bloco de um serviço do compose (indentação de 2 espaços). */
function limits(service: string): { mb: number; cpus: number } {
  const block = compose.match(new RegExp(`^  ${service}:\\n((?:    .*\\n|\\s*\\n)+)`, "m"))?.[1];
  if (!block) throw new Error(`serviço ${service} não achado no compose`);
  const mem = block.match(/^\s+mem_limit:\s*(\d+)m\s*$/m)?.[1];
  const cpus = block.match(/^\s+cpus:\s*([\d.]+)\s*$/m)?.[1];
  if (!mem || !cpus) throw new Error(`serviço ${service} sem mem_limit ou cpus`);
  return { mb: Number(mem), cpus: Number(cpus) };
}

/** A linha da tabela da doc para o serviço: "| db | 768 MB, 0,5 CPU | ...". */
function documented(label: string): { mb: number; cpus: number } {
  const row = doc.match(new RegExp(`^\\| ${label} \\| (\\d+) MB, ([\\d,]+) CPU`, "m"));
  if (!row) throw new Error(`linha ${label} não achada em docs/TESTES.md`);
  return { mb: Number(row[1]), cpus: Number(row[2]!.replace(",", ".")) };
}

describe("plano de capacidade (#43) confere com o compose", () => {
  it.each([
    ["db", "db"],
    ["app", "app"],
    ["kong", "kong"],
    ["auth", "auth, rest"],
    ["rest", "auth, rest"],
  ])("o limite do %s na doc é o do compose", (service, label) => {
    expect(documented(label)).toEqual(limits(service));
  });

  it("a soma citada (2 GB e 1,75 CPU) é a dos serviços que sobem sempre", () => {
    const all = ["db", "app", "kong", "auth", "rest"].map(limits);
    expect(all.reduce((s, l) => s + l.mb, 0)).toBe(2048);
    expect(all.reduce((s, l) => s + l.cpus, 0)).toBeCloseTo(1.75);
    expect(doc).toContain("somam 2 GB e 1,75 CPU");
  });
});
