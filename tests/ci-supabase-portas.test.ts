// #435: o `supabase start` publica as portas 54320-54329 no host, e elas ficam dentro da faixa de portas
// efêmeras do Linux (32768-60999). Uma conexão de saída qualquer do runner (o npm e o Playwright baixando em
// paralelo) pode pegar uma delas como porta de origem, e a subida falha com "address already in use". Cada job
// que sobe o Supabase reserva a faixa no kernel antes, para ela não ser dada a conexões de saída.
import { readdirSync, readFileSync } from "node:fs";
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
