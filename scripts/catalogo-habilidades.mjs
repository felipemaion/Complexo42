#!/usr/bin/env node
// Lê o material do catálogo (Markdown, tabelas "| Habilidade | Sinônimos |" sob "### Grupo") e imprime as linhas SQL
//   ('Grupo', 'Habilidade', array['sinônimo', ...])
// para colar na lista de `supabase/tests/catalogo_habilidades.test.sql` (o teste compara o banco com ela). Uso:
//   node scripts/catalogo-habilidades.mjs <catalogo-habilidades.md>
import { readFileSync } from "node:fs";

const q = (s) => `'${s.replaceAll("'", "''")}'`;
const grupo = (titulo) => titulo.replace(/^\d+\.\s*/, "").replace(/\s*\(.*\)$/, "").trim();

export function lerCatalogo(markdown) {
  const out = [];
  let atual = null;
  for (const linha of markdown.split("\n")) {
    const h = linha.match(/^### (.+)/);
    if (h) { atual = grupo(h[1]); continue; }
    if (linha.startsWith("## ")) atual = null;
    const c = linha.match(/^\| ([^|]+?) \| ([^|]+?) \|$/);
    if (atual && c && c[1] !== "Habilidade") out.push({ grupo: atual, nome: c[1], sinonimos: c[2].split(",").map((s) => s.trim()) });
  }
  return out;
}

export const linhaSql = (h) => `  (${q(h.grupo)}, ${q(h.nome)}, array[${h.sinonimos.map(q).join(", ")}])`;

if (import.meta.url === `file://${process.argv[1]}`) {
  const lista = lerCatalogo(readFileSync(process.argv[2], "utf8"));
  console.log(lista.map(linhaSql).join(",\n"));
}
