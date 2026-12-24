#!/usr/bin/env node
// Usuários fictícios da carga (#75): `preparar` cria contas carga-N@exemplo.invalid e grava as sessões em
// tests/load/sessoes.json (tokens: fora do git); `limpar` apaga as contas listadas nesse arquivo.
//   CARGA_API_URL, CARGA_ANON_KEY, CARGA_SERVICE_ROLE_KEY e as chaves de cifra do app (.env.local)
//   npm run carga:usuarios -- preparar --gestores 15 --membros 100 --novos 0 | limpar
// Só no local e no staging (tests/load/alvo.ts); no servidor, pelo Kong interno (docs/CAPACIDADE.md). Produção nunca.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServerClient } from "@supabase/ssr";
import { alvoPermitido } from "../tests/load/alvo.ts";
import { apagaContas } from "../tests/load/contas.ts";
import { readConsentVersion } from "./seed-fake-profiles.mjs";

const ARQUIVO = new URL("../tests/load/sessoes.json", import.meta.url);
const SAO_PAULO = 3550308;

const [acao, ...resto] = process.argv.slice(2);
const opcao = (nome, padrao) => {
  const i = resto.indexOf(`--${nome}`);
  return i < 0 ? padrao : Number(resto[i + 1]);
};
const env = (nome) => {
  if (!process.env[nome]) throw new Error(`falta ${nome}`);
  return process.env[nome];
};

const api = alvoPermitido(env("CARGA_API_URL"), {
  staging: process.env.STAGING_HOST,
  confirmaStaging: process.env.CONFIRMO_STAGING,
  ambienteDeTestes: process.env.AMBIENTE_DE_TESTES,
});
const anon = env("CARGA_ANON_KEY");
const servico = env("CARGA_SERVICE_ROLE_KEY");

// O Auth limita o ritmo (429): espera e tenta de novo.
async function chama(caminho, init = {}, token = servico, tentativa = 1) {
  const res = await fetch(`${api}${caminho}`, {
    ...init,
    headers: { apikey: token === servico ? servico : anon, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init.headers },
  });
  if (res.status === 429 && tentativa <= 10) {
    await new Promise((r) => setTimeout(r, 30_000));
    return chama(caminho, init, token, tentativa + 1);
  }
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${caminho}: ${res.status} ${(await res.text()).slice(0, 600)}`);
  const texto = await res.text();
  return texto ? JSON.parse(texto) : null;
}

const grava = (caminho, corpo) => chama(caminho, { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(corpo) });

// Os cookies saem do mesmo @supabase/ssr do app, com o mesmo nome de cookie.
async function entra(email) {
  const link = await chama("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) });
  const cookies = new Map();
  const cliente = createServerClient(api, anon, {
    cookieOptions: { name: "sb-app-auth-token" },
    cookies: {
      getAll: () => [...cookies].map(([name, value]) => ({ name, value })),
      setAll: (novos) => novos.forEach((c) => cookies.set(c.name, c.value)),
    },
  });
  const { data, error } = await cliente.auth.verifyOtp({ type: "magiclink", token_hash: link.hashed_token });
  if (error) throw new Error(`login de ${email}: ${error.message}`);
  // O @supabase/ssr grava o cookie num evento assíncrono do Auth.
  await new Promise((r) => setTimeout(r, 50));
  if (cookies.size === 0) throw new Error(`login de ${email}: nenhum cookie gravado`);
  return { cookies: Object.fromEntries(cookies), token: data.session.access_token };
}

async function preparar() {
  if (existsSync(ARQUIVO)) throw new Error("tests/load/sessoes.json já existe: rode `limpar` antes");
  const { encryptField } = await import("../src/server/crypto/index.ts");
  const versao = readConsentVersion(readFileSync(new URL("../config/consent.ts", import.meta.url), "utf8"));
  const quantos = { gestor: opcao("gestores", 15), membro: opcao("membros", 100), novo: opcao("novos", 0) };
  const sessoes = [];
  let n = 0;
  for (const [papel, total] of Object.entries(quantos)) {
    for (let i = 0; i < total; i += 1) {
      n += 1;
      const email = `carga-${n}@exemplo.invalid`;
      const { id } = await chama("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) });
      // Grava o id antes do resto: uma falha no meio ainda deixa o `limpar` achar a conta.
      const sessao = { id, papel, cookies: {} };
      sessoes.push(sessao);
      writeFileSync(ARQUIVO, JSON.stringify(sessoes), { mode: 0o600 });
      if (papel !== "novo") {
        await grava("/rest/v1/profiles", {
          id,
          display_name_enc: await encryptField(`Carga Ficticia ${n}`, { table: "profiles", column: "display_name_enc", rowId: id }),
          municipality_code: SAO_PAULO,
          consent_version: versao,
          consent_at: new Date().toISOString(),
          access_status: "active",
          status: "active",
        });
        await grava("/rest/v1/consent_acceptances", { user_id: id, version: versao });
      }
      const { cookies, token } = await entra(email);
      sessao.cookies = cookies;
      if (papel !== "novo") {
        await chama("/rest/v1/rpc/accept_house", { method: "POST", body: JSON.stringify({ p_house_key: "esparta", p_join_method: "self", p_term_version: null }) }, token);
      }
      if (papel === "gestor") {
        const [sp] = await chama("/rest/v1/units?select=id&path=eq.br.sp");
        await grava("/rest/v1/role_assignments", { profile_id: id, unit_id: sp.id, role: "manager" });
        // As habilidades que a busca da carga vai alternar.
        sessao.habilidades = (await chama("/rest/v1/skills?select=id&limit=20")).map((h) => h.id);
      }
      writeFileSync(ARQUIVO, JSON.stringify(sessoes), { mode: 0o600 });
    }
  }
  console.log(`carga-usuarios: ${sessoes.length} contas fictícias prontas; as sessões valem 1 h.`);
}

async function limpar() {
  if (!existsSync(ARQUIVO)) return console.log("carga-usuarios: nada a limpar.");
  const sessoes = JSON.parse(readFileSync(ARQUIVO, "utf8"));
  await apagaContas(
    sessoes,
    (id) => chama(`/auth/v1/admin/users/${id}`, { method: "DELETE" }),
    (restam) => writeFileSync(ARQUIVO, JSON.stringify(restam), { mode: 0o600 }),
  );
  rmSync(ARQUIVO);
  console.log(`carga-usuarios: ${sessoes.length} contas apagadas.`);
}

const acoes = { preparar, limpar };
if (!acoes[acao]) throw new Error("use: preparar [--gestores N] [--membros N] [--novos N] | limpar");
await acoes[acao]();
