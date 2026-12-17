// Seeds em volume (#74): o gerador é puro e determinístico, a cifra passa pelo mesmo caminho do app (contexto/AAD por
// linha) e a trava recusa tudo que não for o banco local, com `--sim-local` explícito. O banco em si é conferido à mão
// (sem Docker no CI para 50 mil linhas): aqui se prova a forma do que seria enviado.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { academyYears } from "@/modules/academy/domain/years";
import {
  assertLocalTarget,
  batchRanges,
  buildBatchSql,
  buildVolumePerson,
  catalogSql,
  cleanSql,
  copyField,
  isFictionalEmail,
  nonFictionalAccountsSql,
  parseVolumeArgs,
  psqlInContainer,
  readDbPort,
  volumeEmail,
  volumeId,
  volumeName,
  volumePhone,
  volumeSizes,
  type VolumeCatalog,
  teamWorkSql,
  activitiesSql,
  readCohortYears,
} from "../scripts/volume-seed.mjs";

const SKILLS = Array.from({ length: 47 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
const catalog: VolumeCatalog = {
  municipalities: [3550308, 3548708, 3547809, 3518800, 3548500, 3513801, 3552205, 3529401].map((code) => ({ code })),
  skillIds: SKILLS,
  houseKeys: ["casa-a", "casa-b", "casa-c"],
  teamUnitIds: ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"],
};
const LOCAL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

describe("parseVolumeArgs", () => {
  it("os três tamanhos do piloto, da expansão e além da margem", () => {
    expect(volumeSizes).toEqual([2000, 50000, 500000]);
  });
  it("lê --count, --seed, --db e --sim-local", () => {
    expect(parseVolumeArgs(["--count", "2000", "--seed", "7", "--sim-local"])).toEqual({
      count: 2000,
      seed: 7,
      clean: false,
      simLocal: true,
      db: LOCAL,
    });
    expect(parseVolumeArgs(["--clean", "--sim-local"]).clean).toBe(true);
    expect(parseVolumeArgs(["--count=50", "--db=postgresql://u:p@localhost:54322/x"]).db).toBe("postgresql://u:p@localhost:54322/x");
  });
  it("recusa quantidade inválida ou acima de 500 mil, e opção desconhecida", () => {
    for (const bad of ["0", "-1", "1.5", "abc", "500001"]) expect(() => parseVolumeArgs(["--count", bad])).toThrow(/count/);
    expect(() => parseVolumeArgs(["--count"])).toThrow(/count/);
    expect(() => parseVolumeArgs(["--tudo"])).toThrow(/desconhecida/);
  });
  it("sem --count nem --clean, pede a quantidade", () => {
    expect(() => parseVolumeArgs([])).toThrow(/count/);
  });
});

describe("assertLocalTarget (nunca em servidor)", () => {
  const ok = { dbUrl: LOCAL, localPort: 54322, simLocal: true };
  it("aceita o banco local com --sim-local", () => {
    expect(() => assertLocalTarget(ok)).not.toThrow();
    expect(() => assertLocalTarget({ ...ok, dbUrl: "postgresql://postgres:postgres@localhost:54322/postgres" })).not.toThrow();
  });
  it("recusa sem --sim-local", () => {
    expect(() => assertLocalTarget({ ...ok, simLocal: false })).toThrow(/--sim-local/);
  });
  it("recusa produção", () => {
    expect(() => assertLocalTarget({ ...ok, nodeEnv: "production" })).toThrow(/produção/);
  });
  it.each([
    "postgresql://u:p@db.projeto.exemplo.org:5432/postgres",
    "postgresql://u:p@127.0.0.1.evil.com:54322/postgres",
    "postgresql://u:p@localhost.evil.com:54322/postgres",
    "postgresql://u:p@10.0.0.5:54322/postgres",
    "postgresql://u:p@[::1]:54322/postgres",
  ])("recusa host que não é local: %s", (dbUrl) => {
    expect(() => assertLocalTarget({ ...ok, dbUrl })).toThrow(/não é local/);
  });
  it.each(["postgresql://u:p@127.0.0.1:5432/postgres", "postgresql://u:p@127.0.0.1/postgres", "postgresql://u:p@127.0.0.1:54321/postgres"])(
    "recusa porta que não é a do Supabase local: %s",
    (dbUrl) => {
      expect(() => assertLocalTarget({ ...ok, dbUrl })).toThrow(/porta/);
    },
  );
  it.each([
    "postgresql://u:p@127.0.0.1:54322/postgres?host=staging.exemplo&port=5432",
    "postgresql://u:p@127.0.0.1:54322/postgres?port=5432",
    "postgresql://u:p@127.0.0.1:54322/postgres#x",
    "postgresql://u:p@127.0.0.1:54322/postgres?",
  ])("recusa URL com parâmetros, que no libpq trocam o destino: %s", (dbUrl) => {
    expect(() => assertLocalTarget({ ...ok, dbUrl })).toThrow(/parâmetros/);
  });
  it("recusa URL ilegível", () => {
    expect(() => assertLocalTarget({ ...ok, dbUrl: "isto não é url" })).toThrow();
  });
});

describe("psqlInContainer (máquina sem psql)", () => {
  const toml = 'project_id = "complexo42"\n[db]\nport = 54322\n';

  it("usa o psql do contêiner do banco deste projeto, no banco que a URL pede", () => {
    const argv = psqlInContainer(toml, "postgresql://postgres:postgres@127.0.0.1:54322/postgres");
    expect(argv).toEqual(["exec", "-i", "supabase_db_complexo42", "psql", "-U", "postgres", "-d", "postgres"]);
  });

  it("recusa sem project_id, em vez de adivinhar o contêiner", () => {
    expect(() => psqlInContainer("[db]\nport = 54322\n", "postgresql://127.0.0.1:54322/postgres")).toThrow(/project_id/);
  });
});

describe("readDbPort", () => {
  it("lê a porta do [db] do config.toml, não a da API", () => {
    const toml = `[api]\nport = 54321\n\n[db]\nport = 54322\nshadow_port = 54320\n`;
    expect(readDbPort(toml)).toBe(54322);
  });
  it("falha fechado sem a porta", () => {
    expect(() => readDbPort("[api]\nport = 1\n")).toThrow(/porta/);
  });
});

describe("dados 100% fictícios", () => {
  it("só e-mails do domínio reservado deste seed (e o do seed de 50) contam como fictícios", () => {
    expect(isFictionalEmail("vol-1@exemplo.invalid")).toBe(true);
    expect(isFictionalEmail("perfil-ficticio-01@example.com")).toBe(true);
    expect(isFictionalEmail("alguem@gmail.com")).toBe(false);
    expect(isFictionalEmail("vol-1@exemplo.invalid.evil.com")).toBe(false);
  });
  it("id, e-mail, telefone e nome são únicos, determinísticos e no formato reservado", () => {
    const n = 5000;
    const ids = new Set<string>();
    const emails = new Set<string>();
    const phones = new Set<string>();
    for (let i = 1; i <= n; i++) {
      ids.add(volumeId(i));
      emails.add(volumeEmail(i));
      phones.add(volumePhone(i));
    }
    expect([ids.size, emails.size, phones.size]).toEqual([n, n, n]);
    expect(volumeId(1)).toMatch(/^5eed0000-0000-4000-8000-[0-9a-f]{12}$/);
    expect(volumeEmail(7)).toBe("vol-7@exemplo.invalid");
    // A faixa reservada do projeto: +5511900 + 6 dígitos (a partir de 100000), a mesma família do seed pequeno.
    expect(volumePhone(1)).toBe("+5511900100001");
    expect(volumePhone(500000)).toBe("+5511900600000");
    for (let i = 1; i <= 500000; i += 499) expect(volumePhone(i)).toMatch(/^\+5511900[1-6]\d{5}$/);
    expect(volumeName(3)).toMatch(/^\p{L}+ (Exemplo|Teste|Modelo|Demo|Fictício) 3$/u);
  });
  it("o telefone não colide com os 50 do seed pequeno (+55119000000xx)", () => {
    for (let i = 1; i <= 500000; i += 997) expect(volumePhone(i)).not.toMatch(/^\+55119000/);
  });
});

describe("buildVolumePerson", () => {
  const people = Array.from({ length: 6000 }, (_, i) => buildVolumePerson(i + 1, catalog, 1));
  it("é determinístico e depende da semente", () => {
    expect(buildVolumePerson(42, catalog, 1)).toEqual(buildVolumePerson(42, catalog, 1));
    expect(buildVolumePerson(42, catalog, 1)).not.toEqual(buildVolumePerson(42, catalog, 2));
  });
  it("tem de 1 a 8 habilidades distintas do catálogo, a maioria entre 2 e 4", () => {
    for (const p of people) {
      expect(p.skillIds.length).toBeGreaterThanOrEqual(1);
      expect(p.skillIds.length).toBeLessThanOrEqual(8);
      expect(new Set(p.skillIds).size).toBe(p.skillIds.length);
      expect(p.skillIds.every((id) => SKILLS.includes(id))).toBe(true);
    }
    const middle = people.filter((p) => p.skillIds.length >= 2 && p.skillIds.length <= 4).length;
    expect(middle / people.length).toBeGreaterThan(0.55);
    expect(new Set(people.map((p) => p.skillIds.length))).toEqual(new Set([1, 2, 3, 4, 5, 6, 7, 8]));
  });
  it("a capital pesa mais, e todos os municípios aparecem", () => {
    const share = (code: number) => people.filter((p) => p.municipalityCode === code).length / people.length;
    expect(share(3550308)).toBeGreaterThan(0.3);
    expect(share(3550308)).toBeGreaterThan(share(3548708));
    expect(share(3548708)).toBeGreaterThan(share(3529401));
    expect(new Set(people.map((p) => p.municipalityCode)).size).toBe(catalog.municipalities.length);
  });
  it("casa e equipe vêm do catálogo; sem catálogo de casas ou equipes, ficam nulas", () => {
    expect(people.every((p) => catalog.houseKeys.includes(p.houseKey as string))).toBe(true);
    expect(people.every((p) => catalog.teamUnitIds.includes(p.teamUnitId as string))).toBe(true);
    const none = buildVolumePerson(1, { ...catalog, houseKeys: [], teamUnitIds: [] }, 1);
    expect([none.houseKey, none.teamUnitId]).toEqual([null, null]);
  });
  it("o distrito vem da lista do município (só onde há mais de um); sem lista, nulo", () => {
    const withDistricts = { ...catalog, districts: { 3550308: [355030801, 355030802, 355030803], 3548708: [354870801] } };
    const some = Array.from({ length: 500 }, (_, i) => buildVolumePerson(i + 1, withDistricts, 1));
    const capital = some.filter((p) => p.municipalityCode === 3550308);
    expect(capital.length).toBeGreaterThan(50);
    expect(capital.every((p) => [355030801, 355030802, 355030803].includes(p.districtCode as number))).toBe(true);
    expect(new Set(capital.map((p) => p.districtCode)).size).toBe(3);
    expect(some.filter((p) => p.municipalityCode === 3548708).every((p) => p.districtCode === null)).toBe(true);
    expect(people.every((p) => p.districtCode === null)).toBe(true);
  });
  it("recusa catálogo sem município ou com menos de 8 habilidades", () => {
    expect(() => buildVolumePerson(1, { ...catalog, municipalities: [] }, 1)).toThrow(RangeError);
    expect(() => buildVolumePerson(1, { ...catalog, skillIds: SKILLS.slice(0, 5) }, 1)).toThrow(RangeError);
  });
});

describe("turmas no volume", () => {
  const years = [2020, 2021, 2022, 2023];
  const people = Array.from({ length: 4000 }, (_, i) => buildVolumePerson(i + 1, { ...catalog, academyYears: years }, 1));
  const entries = people.flatMap((p) => p.academy);

  it("os anos vêm das turmas de config/instance.ts", () => {
    const source = readFileSync(new URL("../config/instance.ts", import.meta.url), "utf8");
    expect(readCohortYears(source)).toEqual(academyYears());
    expect(() => readCohortYears("export const x = 1;")).toThrow();
  });

  it("a maioria declara um ano, alguns dois, e há quem não declare; anos da configuração, sem repetir", () => {
    const share = (n: number) => people.filter((p) => p.academy.length === n).length / people.length;
    expect(share(0)).toBeGreaterThan(0.1);
    expect(share(1)).toBeGreaterThan(0.6);
    expect(share(2)).toBeGreaterThan(0.05);
    expect(share(0) + share(1) + share(2)).toBeCloseTo(1);
    expect(people.every((p) => new Set(p.academy.map((a) => a.year)).size === p.academy.length)).toBe(true);
    expect(new Set(entries.map((a) => a.year))).toEqual(new Set(years));
  });

  it("a maioria aprovada, com fila pendente e poucos recusados", () => {
    const share = (state: string) => entries.filter((a) => a.state === state).length / entries.length;
    expect(share("approved")).toBeGreaterThan(0.6);
    expect(share("pending")).toBeGreaterThan(0.15);
    expect(share("refused")).toBeGreaterThan(0);
    expect(share("refused")).toBeLessThan(0.1);
  });

  it("não muda o resto da pessoa; sem anos no catálogo, fica sem turma", () => {
    const { academy, ...rest } = people[41]!;
    const { academy: none, ...before } = buildVolumePerson(42, catalog, 1);
    expect(academy).toBeDefined();
    expect(none).toEqual([]);
    expect(rest).toEqual(before);
  });

  it("o lote cifra o ano com o contexto da linha, usa o índice cego e é idempotente", async () => {
    const contexts: { table: string; column: string; rowId: string; plain: string }[] = [];
    const batch = people.slice(0, 20);
    const sql = await buildBatchSql(batch, {
      consentVersion: "v1",
      crypto: {
        encrypt: async (plain, context) => {
          contexts.push({ ...context, plain });
          return "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB";
        },
        blindIndex: async () => "a".repeat(64),
        academyYearIndex: async (id, year) => `${id}:${year}`,
      },
    });
    const expected = batch.flatMap((p) => p.academy.map((a) => ({ table: "profile_academy_years", column: "year_enc", rowId: p.id, plain: String(a.year) })));
    expect(contexts.filter((c) => c.table === "profile_academy_years")).toEqual(expected);
    for (const p of batch) for (const a of p.academy) expect(sql).toContain(`${p.id}:${a.year}`);
    expect(sql).toMatch(/insert into public\.profile_academy_years[^;]+on conflict do nothing/);
  });
});

describe("batchRanges", () => {
  it("divide 1..N em lotes sem sobra nem repetição", () => {
    expect(batchRanges(10, 4)).toEqual([
      [1, 4],
      [5, 8],
      [9, 10],
    ]);
    const all = batchRanges(2000, 700).flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k));
    expect(all).toEqual(Array.from({ length: 2000 }, (_, i) => i + 1));
  });
});

describe("copyField", () => {
  it("escapa tab, quebra de linha e barra, e escreve NULL como \\N", () => {
    expect(copyField("a\tb\nc\\d")).toBe("a\\tb\\nc\\\\d");
    expect(copyField(null)).toBe("\\N");
    expect(copyField(12)).toBe("12");
  });
});

describe("buildBatchSql", () => {
  const contexts: { table: string; column: string; rowId: string }[] = [];
  const crypto = {
    encrypt: async (plain: string, context: { table: string; column: string; rowId: string }) => {
      contexts.push(context);
      return `v1.AAAAAAAAAAAAAAAA.${Buffer.from(plain).toString("base64url")}XXXXXXXXXXXXXXXXXXXXXXXX`;
    },
    blindIndex: async (whatsapp: string) => Buffer.from(whatsapp).toString("hex").padEnd(64, "0").slice(0, 64),
    academyYearIndex: async (id: string, year: number) => `${id}:${year}`,
  };
  const batch = [1, 2, 3].map((i) => buildVolumePerson(i, catalog, 1));

  it("cifra o nome e o WhatsApp de cada pessoa com o contexto da própria linha (AAD)", async () => {
    contexts.length = 0;
    await buildBatchSql(batch, { crypto, consentVersion: "v1" });
    expect(contexts).toEqual(
      batch.flatMap((p) => [
        { table: "profiles", column: "display_name_enc", rowId: p.id },
        { table: "profile_contacts", column: "whatsapp_enc", rowId: p.id },
      ]),
    );
  });

  it("monta uma transação com COPY por tabela e inserção idempotente", async () => {
    const sql = await buildBatchSql(batch, { crypto, consentVersion: "v1" });
    expect(sql.startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    expect(sql.match(/\\\.\n/g)?.length).toBeGreaterThanOrEqual(4);
    for (const table of [
      "auth.users",
      "public.profiles",
      "public.consent_acceptances",
      "public.profile_contacts",
      "public.profile_skills",
      "public.house_members",
      "public.unit_members",
    ]) {
      expect(sql).toContain(`insert into ${table}`);
    }
    expect(sql).toContain("on conflict do nothing");
    for (const p of batch) {
      expect(sql).toContain(p.id);
      expect(sql).toContain(p.email);
    }
  });

  it("fecha o vínculo que a ativação abriu (estado) antes de abrir o da equipe, senão o conflito pula todo mundo", async () => {
    const sql = await buildBatchSql(batch, { crypto, consentVersion: "v1" });
    expect(sql).toMatch(/update public\.unit_members set left_at = now\(\)[^;]*v_teams[^;]*left_at is null;[\s\S]*insert into public\.unit_members/);
  });

  it("leva o distrito para o perfil", async () => {
    const withDistricts = { ...catalog, districts: { 3550308: [355030801, 355030802] } };
    const p = buildVolumePerson(1, withDistricts, 1);
    const sql = await buildBatchSql([p], { crypto, consentVersion: "v1" });
    expect(sql).toContain("district int");
    expect(sql).toContain("district_code");
  });

  it("não escreve nome nem telefone em claro: só o valor cifrado e o índice cego", async () => {
    const sql = await buildBatchSql(batch, { crypto, consentVersion: "v1" });
    for (const p of batch) {
      expect(sql).not.toContain(p.name);
      expect(sql).not.toContain(p.whatsapp);
    }
  });

  it("uma pessoa sem casa ou equipe não gera linha dessas tabelas", async () => {
    const lone = buildVolumePerson(1, { ...catalog, houseKeys: [], teamUnitIds: [] }, 1);
    const sql = await buildBatchSql([lone], { crypto, consentVersion: "v1" });
    expect(sql).not.toMatch(/copy v_houses/);
    expect(sql).not.toMatch(/copy v_teams/);
  });
});

describe("nonFictionalAccountsSql (recusa banco com conta real)", () => {
  it("conta as contas fora dos dois padrões fictícios, os mesmos de isFictionalEmail", () => {
    const sql = nonFictionalAccountsSql();
    expect(sql).toMatch(/^select count\(\*\) from auth\.users/);
    expect(sql).toContain("exemplo\\.invalid");
    expect(sql).toContain("perfil-ficticio-");
    expect(sql).toContain("example\\.com");
    expect(sql).toContain("email is null or");
    expect(sql).not.toMatch(/delete|update|insert|truncate/i);
  });
});

describe("catalogSql (o que o seed lê do banco)", () => {
  it("só equipes sob São Paulo, para o município da RMSP combinar com a equipe", () => {
    expect(catalogSql.teams).toContain("br.sp");
    expect(catalogSql.teams).toContain("'team'");
    expect(catalogSql.municipalities).toContain("rmsp");
  });
  it("só lê (select)", () => {
    for (const sql of Object.values(catalogSql)) expect(sql).toMatch(/^select /);
  });
});

describe("teamWorkSql (missões, tarefas e eventos das equipes do volume)", () => {
  const sql = teamWorkSql();
  it("só trabalha com as contas do volume e grava nas três tabelas, numa transação", () => {
    expect(sql).toContain("5eed0000-%");
    for (const table of ["team_missions", "team_tasks", "team_task_events"]) expect(sql).toContain(`insert into public.${table}`);
    expect(sql.startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
  });
  it("é determinístico e rodar de novo não duplica: ids derivados, conflito ignorado, evento só do que entrou agora", () => {
    expect(teamWorkSql()).toBe(sql);
    expect(sql).not.toMatch(/random\(|gen_random_uuid/);
    expect(sql.match(/on conflict do nothing/g)).toHaveLength(2);
    expect(sql.match(/returning /g)).toHaveLength(2);
  });
  it("não apaga, não atualiza e não mexe em gatilho", () => {
    expect(sql).not.toMatch(/\b(delete|update|truncate|alter)\b/i);
  });
  it("tem missão concluída mesmo com o volume espalhado por muitas equipes: 1 em 4 equipes conclui o primeiro grupo cheio", () => {
    // No CI as equipes criadas pelos outros E2E diluem os 2.000 perfis e o quarto grupo de 20 pode não existir em nenhuma.
    expect(sql).toContain("(n / 20) % 4 = 3 or (n / 20 = 0 and get_byte(decode(md5(unit_id::text), 'hex'), 0) % 4 = 0)");
  });
});

describe("cleanSql", () => {
  it("apaga o trabalho das equipes do volume e religa o gatilho só-inserção da trilha na mesma transação", () => {
    const sql = cleanSql();
    expect(sql.startsWith("begin;")).toBe(true);
    const off = sql.indexOf("disable trigger team_task_events_append_only");
    const wipe = sql.indexOf("delete from public.team_task_events where mission_id::text like '5eed0001-%'");
    const on = sql.indexOf("enable trigger team_task_events_append_only");
    expect(off).toBeGreaterThan(-1);
    expect(wipe).toBeGreaterThan(off);
    expect(on).toBeGreaterThan(wipe);
    expect(sql.indexOf("commit;")).toBeGreaterThan(on);
    // Todo delete tem filtro: nada do que não é do volume sai.
    for (const statement of sql.match(/delete from [^;]+;/g)!) expect(statement).toMatch(/like '(5eed000[123]-%|vol-%@exemplo\.invalid)'/);
  });

  it("apaga só as contas do domínio fictício deste seed", () => {
    const sql = cleanSql();
    expect(sql).toContain("delete from auth.users");
    expect(sql).toContain("vol-%@exemplo.invalid");
    expect(sql).not.toMatch(/truncate/i);
  });
});

// Atividades no volume (#74): é o que dá peso à medição de `can_see_activity` (#633).
describe("activitiesSql", () => {
  const sql = activitiesSql();

  it("roda numa transação, com ids próprios e sem sorteio: a mesma base dá as mesmas atividades", () => {
    expect(sql.startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    expect(sql).toContain("5eed0003-");
    expect(sql).not.toMatch(/random\(\)|gen_random_uuid/);
    expect(sql.match(/on conflict do nothing/g)).toHaveLength(2);
  });

  it("cria nacionais, estaduais, de casa e para uma pessoa só, sem descrição livre", () => {
    for (const kind of ["'nacional'", "'estado'", "'casa:'", "'pessoa:'"]) expect(sql).toContain(kind);
    expect(sql).not.toContain("description");
  });

  it("o --clean apaga as atividades do volume (as respostas vão junto)", () => {
    expect(cleanSql()).toContain("delete from public.activities where id::text like '5eed0003-%';");
  });
});
