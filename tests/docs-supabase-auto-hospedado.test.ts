import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// O Supabase é auto-hospedado (ADR 0009, docs/OPERACAO.md): nada de plano gratuito, teto de 500 MB ou "pg_dump
// semanal" nos docs vivos, e o backup mais antigo tem menos de 4 semanas (7 diários + 4 semanais), não "até 35
// dias". Docs vivos: docs/*.md e os .md da raiz (SECURITY.md, README...). As ADRs ficam de fora: registram a
// decisão e as alternativas da época.
const vivos = [
  ...readdirSync("docs")
    .filter((f) => f.endsWith(".md"))
    .map((f) => join("docs", f)),
  ...readdirSync(".").filter((f) => f.endsWith(".md")),
];
const obsoleto = /plano gratuito do Supabase|staging gratuito|mesmo plano gratuito|uso do plano gratuito|plano gratuito suficiente|teto de 500 MB|pg_dump` semanal|até (cerca de )?35 dias/i;

describe("docs falam do Supabase auto-hospedado", () => {
  it.each(vivos)("%s não cita o plano gratuito do Supabase nem backup de 35 dias", (path) => {
    const linhas = readFileSync(path, "utf8").split("\n").filter((l) => obsoleto.test(l));
    expect(linhas).toEqual([]);
  });

  it("LGPD aponta o backup para o OPERACAO.md", () => {
    const texto = readFileSync("docs/LGPD_E_SEGURANCA.md", "utf8").replace(/\s+/g, " ");
    expect(texto).toContain("Backup cifrado e restauração (#84)");
  });
});
