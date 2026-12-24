// Cadastro e e-mail no lançamento (#73, ADR 0030): plano grátis do relay, convites em lotes.
// O .yml é lido como texto, com a chave ancorada no começo da linha: comentário que a cite não conta.
import { readFileSync } from "node:fs";
import { instance } from "@config/instance";
import { describe, expect, it } from "vitest";

const compose = readFileSync("deploy/docker-compose.supabase.yml", "utf8");
const envExample = readFileSync("deploy/env.example", "utf8");

function composeValue(key: string): string | null {
  const match = new RegExp(`^[ \\t]*${key}:[ \\t]*"?([^"#\\n]*?)"?[ \\t]*(?:#.*)?$`, "m").exec(compose);
  return match?.[1] ?? null;
}

const lote = 80; // convites por dia (decisão de 16/12)
const cotaDiaria = 100; // Resend Free

describe("cadastro e e-mail no lançamento (ADR 0030)", () => {
  it("o cadastro nasce fechado e só abre por variável do ambiente", () => {
    expect(composeValue("GOTRUE_DISABLE_SIGNUP")).toBe("${DISABLE_SIGNUP:-true}");
    expect(envExample).toMatch(/^DISABLE_SIGNUP=true$/m);
  });

  it("o limite por hora deixa um lote sair em 2 h sem passar da cota do dia numa hora só", () => {
    const porHora = Number(composeValue("GOTRUE_RATE_LIMIT_EMAIL_SENT"));
    expect(porHora * 2).toBeGreaterThanOrEqual(lote);
    expect(porHora).toBeLessThan(cotaDiaria);
  });

  it("a conferência de link repõe mais rápido que o pedido de link", () => {
    expect(composeValue("GOTRUE_RATE_LIMIT_VERIFY")).toBe("100");
  });

  it("o Supabase local usa os mesmos limites do servidor", () => {
    const local = readFileSync("supabase/config.toml", "utf8");
    const limite = (chave: string) => new RegExp(`^${chave} = (\\d+)$`, "m").exec(local)?.[1];
    expect(limite("email_sent")).toBe(composeValue("GOTRUE_RATE_LIMIT_EMAIL_SENT"));
    expect(limite("token_verifications")).toBe(composeValue("GOTRUE_RATE_LIMIT_VERIFY"));
  });

  it("a tela do link pedido diz o que fazer a quem não recebeu", () => {
    expect(instance.auth.emailSent).toContain("Não chegou em 5 minutos? Entre com o Google ou peça outro link mais tarde.");
  });
});
