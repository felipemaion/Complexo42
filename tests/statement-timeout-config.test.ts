import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Limite de tempo por consulta (#426). O `ALTER ROLE ... SET` mora em `pg_db_role_setting`, que é do cluster: o
// `pg_dump` do backup não o leva. Por isso ele está em dois lugares, que precisam dizer o mesmo: a migration (bancos que
// já existiam) e o initdb (todo volume novo, inclusive o da restauração). O teste de restauração confere o resultado.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const migration = read("supabase/migrations/20261203100000_statement_timeout.sql");
const initdb = read("deploy/initdb/02-roles.sh");
const restoreTest = read("deploy/restore-test.sh");
const operacao = read("docs/OPERACAO.md");

const limits = (sql: string) =>
  Object.fromEntries([...sql.matchAll(/alter role (\w+) set statement_timeout = '(\w+)'/gi)].map((m) => [m[1]!.toLowerCase(), m[2]]));

describe("statement_timeout dos papéis do app", () => {
  it("a migration põe 8 s no authenticated e 3 s no anon, e avisa o PostgREST", () => {
    expect(limits(migration)).toEqual({ authenticated: "8s", anon: "3s" });
    expect(migration).toMatch(/notify pgrst, 'reload config'/);
  });

  it("o initdb põe os mesmos limites, porque o pg_dump não leva configuração de papel", () => {
    expect(limits(initdb)).toEqual(limits(migration));
  });

  it("o teste de restauração reprova o banco restaurado sem os limites", () => {
    expect(restoreTest).toMatch(/rolconfig/);
    expect(restoreTest).toContain("anon=3s authenticated=8s");
  });

  it("a operação diz como voltar atrás, com o reload do PostgREST", () => {
    expect(operacao).toMatch(/alter role authenticated reset statement_timeout;/);
    expect(operacao).toMatch(/alter role anon reset statement_timeout;/);
  });
});
