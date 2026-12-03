// #435: o `supabase start` publica as portas 54320-54329 no host, e elas ficam dentro da faixa de portas
// efêmeras do Linux (32768-60999). Uma conexão de saída qualquer do runner (o npm e o Playwright baixando em
// paralelo) pode pegar uma delas como porta de origem, e a subida falha com "address already in use". Cada job
// que sobe o Supabase reserva a faixa no kernel antes, para ela não ser dada a conexões de saída.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RESERVA = "sudo sysctl -w net.ipv4.ip_local_reserved_ports=54320-54329";
const dir = ".github/workflows";
const subidas = readdirSync(dir)
  .filter((f) => /\.ya?ml$/.test(f))
  .flatMap((file) => {
    const texto = readFileSync(join(dir, file), "utf8");
    const jobs = texto.split(/\n(?=  [A-Za-z0-9_-]+:\n)/);
    return jobs
      .filter((job) => /supabase start/.test(job))
      .map((job) => ({ nome: `${file}: ${job.split("\n")[0]?.trim()}`, job }));
  });

describe("jobs que sobem o Supabase local", () => {
  it("existem", () => expect(subidas.length).toBeGreaterThanOrEqual(2));

  it.each(subidas.map((s) => [s.nome, s.job] as const))("%s reserva as portas antes do supabase start", (_nome, job) => {
    const reserva = job.indexOf(RESERVA);
    expect(reserva, "sem a reserva das portas 54320-54329").toBeGreaterThan(-1);
    expect(reserva).toBeLessThan(job.indexOf("supabase start"));
  });
});

// A reserva não bastou (run 47204088722: 54322 ocupada com a reserva aplicada). O script de diagnóstico mostra quem
// ocupa as portas, com o processo, antes do start e na falha, para a próxima ocorrência dizer a causa.
describe("diagnóstico das portas do Supabase", () => {
  it.each(subidas.map((s) => [s.nome, s.job] as const))("%s mostra as portas antes do start e na falha", (_nome, job) => {
    const antes = job.indexOf("scripts/portas-supabase.sh antes");
    expect(antes, "sem o diagnóstico antes do start").toBeGreaterThan(-1);
    expect(antes).toBeLessThan(job.indexOf("supabase start"));
    expect(job, "sem o diagnóstico na falha").toContain("scripts/portas-supabase.sh falha");
  });

  function roda(ss: string, ssSai = 0): string {
    const bin = mkdtempSync(join(tmpdir(), "portas-"));
    const stub = (nome: string, corpo: string) => {
      writeFileSync(join(bin, nome), `#!/usr/bin/env bash\n${corpo}\n`);
      chmodSync(join(bin, nome), 0o755);
    };
    stub("sudo", '"$@"');
    stub("ss", `cat <<'FIM'\n${ss}\nFIM\nexit ${ssSai}`);
    stub("docker", 'echo "docker $*"');
    return execFileSync("bash", ["scripts/portas-supabase.sh", "falha"], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      encoding: "utf8",
    });
  }

  it("lista o socket que segura uma porta da faixa, com o processo, e os containers", () => {
    const out = roda(
      'ESTAB 0 0 10.1.0.5:54322 20.1.2.3:443 users:(("Runner.Worker",pid=812,fd=31))\n' +
        'ESTAB 0 0 10.1.0.5:41000 20.1.2.3:443 users:(("node",pid=900,fd=3))',
    );
    expect(out).toContain('10.1.0.5:54322 20.1.2.3:443 users:(("Runner.Worker"');
    expect(out).not.toContain(":41000");
    expect(out).toContain("docker ps -a");
  });

  it("diz quando a faixa está livre", () => {
    expect(roda("")).toMatch(/nenhum socket nas portas 54320-54329/);
  });

  it("se o ss falhar, diz que falhou em vez de dizer que a faixa está livre", () => {
    const out = roda("", 3);
    expect(out).toMatch(/ss falhou \(código 3\)/);
    expect(out).not.toMatch(/nenhum socket/);
  });
});
