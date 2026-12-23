// Cenários e SLOs da carga (#75), espelho de docs/TESTES.md §5. Sem k6 aqui, para o vitest conferir.
export type Nome = "fumaca" | "esperado" | "pico" | "alem" | "soak";

type Fluxo = { executor: string; exec: string; [chave: string]: unknown };
export type Cenario = { scenarios: Record<string, Fluxo>; thresholds: Record<string, unknown[]> };

const slo = (p95: number, erros: number) => ({
  http_req_duration: [`p(95)<${p95}`],
  http_req_failed: [`rate<${erros}`],
  checks: [`rate>${1 - erros}`],
});

const chegada = (exec: string, rate: number, duration: string, preAllocatedVUs: number): Fluxo => ({
  executor: "constant-arrival-rate",
  exec,
  rate,
  timeUnit: "1s",
  duration,
  preAllocatedVUs,
  maxVUs: preAllocatedVUs,
});

const umaVez = (exec: string, iterations: number): Fluxo => ({ executor: "shared-iterations", exec, vus: 1, iterations });

const segundos = (duracao: string) => Number.parseInt(duracao, 10) * ({ s: 1, m: 60, h: 3600 }[duracao.slice(-1)] ?? Number.NaN);

/** Quantas contas novas o cenário gasta: uma por iteração do fluxo de cadastro. */
export function novosNecessarios({ scenarios }: Cenario): number {
  return Object.values(scenarios)
    .filter((f) => f.exec === "cadastra")
    .reduce((soma, f) => soma + Number(f.iterations ?? Number(f.rate) * segundos(String(f.duration))), 0);
}

/** WhatsApp do cadastro: a faixa fictícia do projeto (docs/TESTES.md), acima da que o seed de volume usa. */
export const telefone = (i: number) => `+5511900${700_000 + i}`;

// Taxas: 2 mil cadastrados, 5% ao mesmo tempo, uma página a cada 20 s = 5 páginas/s. Pico: 40% da base
// (800 pessoas) se cadastrando em 15 min = ~1 cadastro/s, por cima da navegação.
export const CENARIOS: Record<Nome, Cenario> = {
  // Uma passada em cada fluxo, para validar telas e formulários antes dos cenários longos.
  fumaca: {
    scenarios: {
      navegacao: umaVez("navega", 4),
      busca: umaVez("busca", 1),
      cadastro: umaVez("cadastra", 1),
    },
    thresholds: slo(1500, 0.01),
  },
  esperado: {
    scenarios: { navegacao: chegada("navega", 5, "10m", 50), busca: chegada("busca", 1, "10m", 10) },
    thresholds: slo(500, 0.01),
  },
  pico: {
    scenarios: { navegacao: chegada("navega", 9, "15m", 100), cadastro: chegada("cadastra", 1, "15m", 60) },
    thresholds: slo(1500, 0.02),
  },
  alem: {
    scenarios: {
      subida: {
        executor: "ramping-arrival-rate",
        exec: "navega",
        startRate: 5,
        timeUnit: "1s",
        preAllocatedVUs: 200,
        maxVUs: 200,
        stages: [10, 20, 40, 60, 80, 120].map((target) => ({ target, duration: "2m" })),
      },
    },
    // Sem meta: para no primeiro limite, para não continuar batendo num servidor que já caiu.
    thresholds: {
      http_req_failed: [{ threshold: "rate<0.05", abortOnFail: true, delayAbortEval: "30s" }],
      http_req_duration: [{ threshold: "p(95)<5000", abortOnFail: true, delayAbortEval: "30s" }],
    },
  },
  soak: {
    scenarios: { navegacao: chegada("navega", 3, "2h", 40) },
    thresholds: slo(500, 0.01),
  },
};
