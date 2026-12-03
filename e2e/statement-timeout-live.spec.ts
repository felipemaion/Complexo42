import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { uniqueEmail } from "./unique-email";

// Limite de tempo por consulta (#426), pelo caminho de verdade: o PostgREST aplica o `statement_timeout` do papel
// `authenticated` a cada requisição, e a consulta que passa de 8 s volta como erro 57014. O pgTAP só confere a
// configuração (o `set local role` não aplica as do papel). As duas funções de teste são criadas aqui, como postgres,
// e apagadas no fim. Para rodar localmente, com o banco de pé:
//   E2E_LIVE_SUPABASE_URL=<API_URL> E2E_LIVE_ANON_KEY=<ANON_KEY> E2E_LIVE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY> \
//   E2E_LIVE_DB_CONTAINER=<contêiner do banco> npm run test:e2e -- statement-timeout-live
const API = process.env.E2E_LIVE_SUPABASE_URL;
const ANON = process.env.E2E_LIVE_ANON_KEY;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
const DB = process.env.E2E_LIVE_DB_CONTAINER;
test.skip(!API || !ANON || !SERVICE || !DB, "precisa do Supabase local, das chaves e de E2E_LIVE_DB_CONTAINER");
// As funções de teste são de todo o arquivo: em série, para o beforeAll e o afterAll não correrem em paralelo.
test.describe.configure({ mode: "serial" });

const psql = (sql: string) =>
  execFileSync("docker", ["exec", "-i", DB!, "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" });

const setup = `
create function public.e2e_statement_timeout() returns text language sql stable as $$ select current_setting('statement_timeout') $$;
create function public.e2e_sleep(p_seconds double precision) returns void language sql as $$ select pg_sleep(p_seconds) $$;
revoke all on function public.e2e_statement_timeout(), public.e2e_sleep(double precision) from public, anon;
grant execute on function public.e2e_statement_timeout() to anon, authenticated;
grant execute on function public.e2e_sleep(double precision) to authenticated;
notify pgrst, 'reload schema';`;
const teardown = `
drop function if exists public.e2e_statement_timeout();
drop function if exists public.e2e_sleep(double precision);
notify pgrst, 'reload schema';`;

let token = "";

const rpc = (name: string, body: unknown = {}, bearer = token) =>
  fetch(`${API}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: ANON!, Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

test.beforeAll(async () => {
  psql(teardown + setup);
  const email = uniqueEmail("limite.tempo");
  const password = `Limite-${Date.now()}-teste-longa`;
  const created = await fetch(`${API}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  expect(created.status).toBe(200);
  const session = await (
    await fetch(`${API}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: ANON!, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    })
  ).json();
  token = session.access_token;
  expect(token).toBeTruthy();
  // O PostgREST recarrega o schema de forma assíncrona: espera a função aparecer.
  await expect.poll(async () => (await rpc("e2e_statement_timeout")).status, { timeout: 15_000 }).toBe(200);
});

test.afterAll(() => void psql(teardown));

// O papel de conexão do PostgREST (`authenticator`) pode ter limite próprio (a imagem local põe 8 s): o `anon`, com 3 s,
// prova que vale o limite do papel da requisição, não o da conexão.
test("o PostgREST aplica o limite do papel da requisição: 8 s com login, 3 s para visitante", async () => {
  expect(await (await rpc("e2e_statement_timeout")).json()).toBe("8s");
  expect(await (await rpc("e2e_statement_timeout", {}, ANON!)).json()).toBe("3s");
});

test("consulta acima do limite volta como erro 57014", async () => {
  test.setTimeout(60_000);
  const started = Date.now();
  const res = await rpc("e2e_sleep", { p_seconds: 20 });
  const body = await res.json();
  expect(res.ok).toBe(false);
  expect(body.code).toBe("57014");
  expect(Date.now() - started).toBeLessThan(15_000);
});
