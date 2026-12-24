import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { linkCipherRow } from "@/modules/activities/domain/link-checks";
import { decryptWith, encryptWith } from "@/server/crypto/field";
import { importKeyring } from "@/server/crypto/keys";

// `deploy/recifrar.mjs` roda DENTRO do container do app na rotação da chave de cifra (#50). Ele repete a conta de
// `src/server/crypto/field.ts` porque a imagem não traz o código-fonte: aqui se prova que um lê o que o outro grava.
const v1 = randomBytes(32);
const v2 = randomBytes(32);
const blind = randomBytes(32);
const b64 = (key: Buffer) => key.toString("base64");
const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const rotating = { FIELD_ENCRYPTION_KEY: b64(v2), FIELD_ENCRYPTION_KEY_VERSION: "2", FIELD_ENCRYPTION_PREVIOUS_KEYS: `v1:${b64(v1)}` };

type Target = { tabela: string; coluna: string; id: string; linha: string; aad: string };

function run(mode: string, input = "", env: Record<string, string> = rotating) {
  // Pelo `node -e`, como o container do app o recebe.
  const code = readFileSync("deploy/recifrar.mjs", "utf8");
  return spawnSync("node", ["--input-type=module", "-e", code, mode], { input, encoding: "utf8", env: { PATH: process.env.PATH ?? "", ...env } as unknown as NodeJS.ProcessEnv });
}

const ring = (currentVersion: number, keys: [number, Buffer][]) =>
  importKeyring({ currentVersion, fieldKeys: new Map(keys.map(([v, k]) => [v, new Uint8Array(k)])), blindIndexKey: new Uint8Array(blind) });
const catalog = () => JSON.parse(run("catalogo").stdout) as Target[];
const indexOf = (name: string) => catalog().findIndex((t) => `${t.tabela}.${t.coluna}` === name);
/** Linhas do lote que o SQL gerado grava: id, valor antigo, valor novo. */
const batchRows = (sql: string) => sql.split("\n").filter((line) => /^[0-9a-f-]{36}\t/.test(line)).map((line) => line.split("\t") as [string, string, string]);

describe("deploy/recifrar.mjs", () => {
  it("o catálogo cobre toda coluna _enc das migrations", () => {
    const found = new Set<string>();
    for (const file of readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort()) {
      const sql = readFileSync(`supabase/migrations/${file}`, "utf8").replace(/--.*$/gm, "");
      for (const [, table, body] of sql.matchAll(/(?:create table (?:if not exists )?|alter table (?:only )?)public\.(\w+)(.*?);/gs)) {
        for (const [, dropped, column] of body!.matchAll(/(drop column (?:if exists )?)?\b(\w+_enc)\b(?=\s+text|\s*[,;]|\s*$)/g)) {
          if (dropped) found.delete(`${table}.${column}`);
          else if (new RegExp(`\\b${column}\\s+text`).test(body!)) found.add(`${table}.${column}`);
        }
      }
    }
    expect(found.size).toBeGreaterThan(15);
    expect(catalog().map((t) => `${t.tabela}.${t.coluna}`).sort()).toEqual([...found].sort());
  });

  it("recifra da v1 para a v2 com o mesmo contexto que o app usa em cada coluna", async () => {
    const old = await ring(1, [[1, v1]]);
    const next = await ring(2, [[2, v2]]);
    const targets = catalog();
    const lines: string[] = [];
    for (const [i, t] of targets.entries()) {
      // As duas exceções a "tabela.coluna.id": a mensagem retida guarda a cifra da mensagem; o link tem chave composta.
      const table = t.tabela === "message_retained" ? "messages" : t.tabela;
      const rowId = t.tabela === "activity_response_links" ? linkCipherRow(ID, OTHER, "youtube") : ID;
      lines.push([i, ID, rowId, await encryptWith(old, `texto ${i}`, { table, column: t.coluna, rowId })].join("\t"));
    }
    const result = run("recifrar", `${lines.join("\n")}\n`);
    expect(result.status, result.stderr).toBe(0);
    const rows = batchRows(result.stdout);
    expect(rows).toHaveLength(targets.length);
    for (const [i, t] of targets.entries()) {
      const table = t.tabela === "message_retained" ? "messages" : t.tabela;
      const rowId = lines[i]!.split("\t")[2]!;
      expect(rows[i]![1]).toBe(lines[i]!.split("\t")[3]);
      expect(rows[i]![2]).toMatch(/^v2\./);
      expect(await decryptWith(next, rows[i]![2], { table, column: t.coluna, rowId })).toBe(`texto ${i}`);
    }
  });

  it("a trilha da série leva no contexto o id da pessoa, não o do vínculo de casa (#762)", () => {
    const { stdout } = run("consulta-recifrar");
    const person = "(select h.profile_id from public.house_members as h where h.id = house_member_id)";
    expect(stdout).toContain(`house_member_id::text, (${person})::text, analysis_enc from public.series_trail_items`);
    expect(stdout).toContain(`house_member_id::text, (${person} || '_' || network)::text, url_enc from public.series_trail_links`);
  });

  it("grava em transação, sem disparar gatilhos e só se o valor ainda for o lido", async () => {
    const i = indexOf("questionnaire_results.totem_enc");
    const value = await encryptWith(await ring(1, [[1, v1]]), "x", { table: "questionnaire_results", column: "totem_enc", rowId: ID });
    const { stdout } = run("recifrar", `${i}\t${ID}\t${ID}\t${value}\n`);
    expect(stdout).toMatch(/begin;\nset local session_replication_role = replica;/);
    expect(stdout).toMatch(/update public\.questionnaire_results as d set totem_enc = l\.novo from lote as l where d\.profile_id = l\.id and d\.totem_enc = l\.antigo;\ncommit;/);
  });

  it("divide em lotes, um commit por lote", async () => {
    const i = indexOf("messages.body_enc");
    const value = await encryptWith(await ring(1, [[1, v1]]), "oi", { table: "messages", column: "body_enc", rowId: ID });
    const { stdout } = run("recifrar", `${i}\t${ID}\t${ID}\t${value}\n`.repeat(1001));
    expect(stdout.match(/^commit;$/gm)).toHaveLength(3);
    expect(batchRows(stdout)).toHaveLength(1001);
  });

  it("valor ilegível fica como está, é contado e sai 3; os demais seguem", async () => {
    const i = indexOf("profiles.display_name_enc");
    const context = { table: "profiles", column: "display_name_enc", rowId: ID };
    const good = await encryptWith(await ring(1, [[1, v1]]), "Ana Fictícia", context);
    const input = [good, "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB", "lixo", good.replace(/^v1/, "v7")].map((v) => `${i}\t${ID}\t${ID}\t${v}\n`).join("");
    const result = run("recifrar", input);
    expect(result.status).toBe(3);
    expect(batchRows(result.stdout)).toHaveLength(1);
    expect(result.stderr).toContain("profiles.display_name_enc: 3");
    for (const secret of ["Ana", ID, good, b64(v1), b64(v2)]) expect(result.stderr).not.toContain(secret);
  });

  it("conferir: 0 com tudo na chave atual e legível; 3 com valor antigo ou ilegível", async () => {
    const i = indexOf("profiles.display_name_enc");
    const context = { table: "profiles", column: "display_name_enc", rowId: ID };
    const current = await encryptWith(await ring(2, [[2, v2]]), "Ana", context);
    const old = await encryptWith(await ring(1, [[1, v1]]), "Ana", context);
    const line = (v: string) => `${i}\t${ID}\t${ID}\t${v}\n`;
    const ok = run("conferir", line(current));
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain("profiles.display_name_enc: 1 na v2, 0 a recifrar, 0 ilegíveis");
    const pending = run("conferir", line(current) + line(old));
    expect(pending.status).toBe(3);
    expect(pending.stdout).toContain("profiles.display_name_enc: 1 na v2, 1 a recifrar, 0 ilegíveis");
    const broken = run("conferir", line(current.replace(/.{4}$/, "AAAA")));
    expect(broken.status).toBe(3);
    expect(broken.stdout).toContain("0 na v2, 0 a recifrar, 1 ilegíveis");
  });

  it("a volta: a chave antiga entra como versão nova e lê tudo de novo", async () => {
    const i = indexOf("profiles.display_name_enc");
    const context = { table: "profiles", column: "display_name_enc", rowId: ID };
    const value = await encryptWith(await ring(2, [[2, v2]]), "Ana", context);
    const back = { FIELD_ENCRYPTION_KEY: b64(v1), FIELD_ENCRYPTION_KEY_VERSION: "3", FIELD_ENCRYPTION_PREVIOUS_KEYS: `v1:${b64(v1)},v2:${b64(v2)}` };
    const [row] = batchRows(run("recifrar", `${i}\t${ID}\t${ID}\t${value}\n`, back).stdout);
    expect(await decryptWith(await ring(3, [[3, v1]]), row![2], context)).toBe("Ana");
  });

  it("recusa ambiente inválido e modo desconhecido, sem ecoar a chave", () => {
    for (const env of [
      { ...rotating, FIELD_ENCRYPTION_KEY: "" },
      { ...rotating, FIELD_ENCRYPTION_KEY: "curta" },
      { ...rotating, FIELD_ENCRYPTION_PREVIOUS_KEYS: `v2:${b64(v1)}` },
      { ...rotating, FIELD_ENCRYPTION_PREVIOUS_KEYS: b64(v1) },
      { ...rotating, FIELD_ENCRYPTION_KEY_VERSION: "0" },
    ]) {
      const result = run("consulta-recifrar", "", env);
      expect(result.status).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).not.toContain(b64(v1));
    }
    expect(run("apagar").status).toBe(2);
  });

  it("a versão vazia, como o compose a repassa, vale 1", () => {
    const result = run("consulta-recifrar", "", { FIELD_ENCRYPTION_KEY: b64(v1), FIELD_ENCRYPTION_KEY_VERSION: "", FIELD_ENCRYPTION_PREVIOUS_KEYS: "" });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("not like 'v1.%'");
  });
});
