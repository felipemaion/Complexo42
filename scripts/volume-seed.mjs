// Seeds em volume (#74): a parte PURA do gerador de 2 mil, 50 mil e 500 mil perfis fictícios para medir desempenho
// (busca por habilidade, #23). Sem `Math.random`, sem relógio e sem rede: a mesma `--seed` gera as mesmas pessoas, e a
// trava de "só local" é função testada. Quem fala com o banco é `seed-volume.mjs`.
//
// Tudo é fictício: nome com sobrenome de teste, e-mail em `@exemplo.invalid` (domínio reservado, RFC 2606) e telefone
// `+5511900` + 6 dígitos a partir de 100000 (a mesma família reservada do seed pequeno, +55119000000NN, #8, sem colidir
// com ele; é fictício só por convenção, nunca use em dado real).

export const volumeSizes = [2000, 50000, 500000];
export const volumeEmailDomain = "exemplo.invalid";
export const defaultVolumeDb = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

const maxCount = 500000;
const capitalCode = 3550308;
const givenNames = ["Ana", "Bruno", "Carla", "Diego", "Elisa", "Fábio", "Gabriela", "Hugo", "Isabela", "João"];
const fictionalSurnames = ["Exemplo", "Teste", "Modelo", "Demo", "Fictício"];
// Quantas habilidades cada pessoa tem, de 1 a 8 (em %): a maioria entre 2 e 4.
const skillCountWeights = [8, 18, 24, 22, 14, 8, 4, 2];
const localHosts = new Set(["127.0.0.1", "localhost"]);

/** Lê as opções da linha de comando (`--count N`, `--seed N`, `--db URL`, `--clean`, `--sim-local`). */
export function parseVolumeArgs(argv) {
  const args = { count: 0, seed: 1, clean: false, simLocal: false, db: defaultVolumeDb };
  let countGiven = false;
  const list = [...argv];
  const take = (name, inline) => {
    if (inline !== undefined) return inline;
    const next = list.shift();
    if (next === undefined || next.startsWith("--")) throw new RangeError(`${name}: faltou o valor`);
    return next;
  };
  while (list.length > 0) {
    const raw = list.shift();
    const eq = raw.indexOf("=");
    const flag = eq === -1 ? raw : raw.slice(0, eq);
    const inline = eq === -1 ? undefined : raw.slice(eq + 1);
    if (flag === "--count") {
      const value = take("--count", inline);
      if (!/^[0-9]+$/.test(value) || Number(value) < 1 || Number(value) > maxCount) {
        throw new RangeError(`--count: um inteiro de 1 a ${maxCount} (use 2000, 50000 ou 500000)`);
      }
      args.count = Number(value);
      countGiven = true;
    } else if (flag === "--seed") {
      const value = take("--seed", inline);
      if (!/^[0-9]{1,9}$/.test(value)) throw new RangeError("--seed: um inteiro de 0 a 999999999");
      args.seed = Number(value);
    } else if (flag === "--db") {
      args.db = take("--db", inline);
    } else if (flag === "--clean") {
      args.clean = true;
    } else if (flag === "--sim-local") {
      args.simLocal = true;
    } else {
      throw new RangeError(`opção desconhecida: ${flag}`);
    }
  }
  if (!countGiven && !args.clean) throw new RangeError("--count: informe a quantidade (2000, 50000 ou 500000) ou use --clean");
  return args;
}

/** A porta do banco do Supabase local, lida da seção `[db]` do `supabase/config.toml`. */
export function readDbPort(configToml) {
  const section = /^\[db\]\s*$/m.exec(configToml);
  const rest = section ? configToml.slice(section.index + section[0].length) : "";
  const next = rest.search(/^\[/m);
  const body = next === -1 ? rest : rest.slice(0, next);
  const port = /^\s*port\s*=\s*(\d+)/m.exec(body)?.[1];
  if (!port) throw new Error("não achei a porta do banco em supabase/config.toml ([db] port)");
  return Number(port);
}

/**
 * Argumentos do `docker` para rodar o `psql` de dentro do contêiner do banco (`supabase_db_<project_id>`), para quem não tem
 * o cliente no host: o Docker o Supabase local já exige. A URL só escolhe o banco (quem a confere é `assertLocalTarget`).
 */
export function psqlInContainer(configToml, dbUrl) {
  const projectId = /^project_id\s*=\s*"([A-Za-z0-9._-]+)"/m.exec(configToml)?.[1];
  if (!projectId) throw new Error("não achei o project_id em supabase/config.toml");
  const database = new URL(dbUrl).pathname.slice(1) || "postgres";
  return ["exec", "-i", `supabase_db_${projectId}`, "psql", "-U", "postgres", "-d", database];
}

/**
 * A trava de "nunca no servidor": produção recusada, só 127.0.0.1/localhost, só a porta do banco do Supabase local
 * (a do `config.toml`), e o `--sim-local` explícito. Falha fechado em qualquer dúvida.
 */
export function assertLocalTarget({ dbUrl, localPort, simLocal, nodeEnv }) {
  if (nodeEnv === "production") throw new Error("recusado: produção (NODE_ENV=production); este seed é só para o banco local.");
  if (!simLocal) throw new Error("recusado: confirme que é o banco local com --sim-local.");
  const url = new URL(dbUrl);
  // No libpq, `?host=` e `?port=` na URL trocam o destino que está na autoridade: só se aceita a URL pelada.
  if (/[?#]/.test(dbUrl)) throw new Error("recusado: a URL do banco não pode ter parâmetros (?host= e ?port= trocam o destino).");
  if (!localHosts.has(url.hostname)) throw new Error("recusado: o endereço do banco não é local (só 127.0.0.1 ou localhost).");
  if (url.port !== String(localPort)) throw new Error(`recusado: a porta não é a do Supabase local (${localPort}).`);
}

/** Só os e-mails fictícios deste seed, do seed pequeno (#8) e do benchmark entram num banco que receberá o volume. */
export function isFictionalEmail(email) {
  return /^[a-z0-9-]+@exemplo\.invalid$/.test(email) || /^perfil-ficticio-[0-9]+@example\.com$/.test(email);
}

/** Conta as contas que NÃO são fictícias: se for diferente de zero, o seed recusa rodar (banco com gente de verdade). */
export function nonFictionalAccountsSql() {
  return (
    "select count(*) from auth.users where email is null or " +
    "(email !~ '^[a-z0-9-]+@exemplo\\.invalid$' and email !~ '^perfil-ficticio-[0-9]+@example\\.com$')"
  );
}

/** O que o seed lê do banco (só `select`): a RMSP, as habilidades, as casas, as equipes de SP e os distritos da RMSP. */
export const catalogSql = {
  municipalities: "select code from public.municipalities where metro_region = 'rmsp' order by code",
  skills: "select id from public.skills order by name",
  houses: "select key from public.houses where active order by key",
  // Só equipes sob São Paulo: o município da RMSP combina com a equipe do mesmo estado.
  teams:
    "select u.id from public.units as u join public.unit_types as t on t.id = u.type_id " +
    "where t.key = 'team' and u.status = 'active' and u.path operator(extensions.<@) 'br.sp'::extensions.ltree order by u.path",
  districts:
    "select municipality_code, code from public.districts " +
    "where municipality_code in (select code from public.municipalities where metro_region = 'rmsp') order by code",
};

const hex12 = (index) => index.toString(16).padStart(12, "0");
export const volumeId = (index) => `5eed0000-0000-4000-8000-${hex12(index)}`;
export const volumeEmail = (index) => `vol-${index}@${volumeEmailDomain}`;
export const volumePhone = (index) => `+5511900${100_000 + index}`;
export const volumeName = (index) =>
  `${givenNames[index % givenNames.length]} ${fictionalSurnames[Math.floor(index / givenNames.length) % fictionalSurnames.length]} ${index}`;

/** Gerador pseudoaleatório pequeno e determinístico (mulberry32), um por pessoa. */
function rngFor(index, seed) {
  let state = (Math.imul(index, 0x9e3779b1) ^ Math.imul(seed + 1, 0x85ebca6b)) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sorteia um índice pela tabela de pesos acumulados. */
function pick(cumulativeWeights, roll) {
  const target = roll * cumulativeWeights.at(-1);
  let low = 0;
  let high = cumulativeWeights.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (cumulativeWeights[mid] > target) high = mid;
    else low = mid + 1;
  }
  return low;
}

const cumulative = (weights) => weights.reduce((acc, weight) => (acc.push((acc.at(-1) ?? 0) + weight), acc), []);

// Pesos por catálogo (calculados uma vez): a capital com 35%, o resto em Zipf; habilidades com popularidade em Zipf suave.
const tables = new WeakMap();
function tablesFor(catalog) {
  let found = tables.get(catalog);
  if (found) return found;
  const codes = catalog.municipalities.map((m) => m.code);
  const hasCapital = codes.includes(capitalCode);
  const others = codes.filter((code) => code !== capitalCode);
  const zipf = others.map((_, rank) => 1 / (rank + 1));
  const zipfTotal = zipf.reduce((a, b) => a + b, 0) || 1;
  const municipalityWeights = hasCapital
    ? [0.35, ...zipf.map((w) => (0.65 * w) / zipfTotal)]
    : codes.map((_, rank) => 1 / (rank + 1));
  found = {
    municipalityCodes: hasCapital ? [capitalCode, ...others] : codes,
    municipalities: cumulative(municipalityWeights),
    skillCounts: cumulative(skillCountWeights),
    skills: cumulative(catalog.skillIds.map((_, rank) => 1 / (rank + 1) ** 0.7)),
  };
  tables.set(catalog, found);
  return found;
}

/**
 * Uma pessoa fictícia, só pelo número dela e pela semente. Município com pesos (capital à frente), de 1 a 8 habilidades
 * distintas (algumas mais populares), uma casa e uma equipe do catálogo (nulas se o catálogo não tiver).
 */
export function buildVolumePerson(index, catalog, seed = 1) {
  if (catalog.municipalities.length < 1) throw new RangeError("catálogo sem município");
  if (catalog.skillIds.length < skillCountWeights.length) throw new RangeError("catálogo com menos de 8 habilidades");
  const t = tablesFor(catalog);
  const next = rngFor(index, seed);
  const municipalityCode = t.municipalityCodes[pick(t.municipalities, next())];
  const wanted = pick(t.skillCounts, next()) + 1;
  const chosen = new Set();
  while (chosen.size < wanted) chosen.add(pick(t.skills, next()));
  const houseKey = catalog.houseKeys.length > 0 ? catalog.houseKeys[Math.floor(next() * catalog.houseKeys.length)] : null;
  const teamUnitId = catalog.teamUnitIds.length > 0 ? catalog.teamUnitIds[Math.floor(next() * catalog.teamUnitIds.length)] : null;
  // Distrito só onde o município tem mais de um (o seed pequeno também deixa nulo nos de um só, #175).
  const districts = catalog.districts?.[municipalityCode];
  const districtCode = districts && districts.length > 1 ? districts[Math.floor(next() * districts.length)] : null;
  // Sorteado por último: quem já existia continua igual com a mesma `--seed`.
  const academy = buildAcademy(catalog.academyYears ?? [], next);
  return {
    index,
    id: volumeId(index),
    email: volumeEmail(index),
    name: volumeName(index),
    whatsapp: volumePhone(index),
    municipalityCode,
    districtCode,
    skillIds: [...chosen].map((i) => catalog.skillIds[i]),
    houseKey,
    teamUnitId,
    academy,
  };
}

/** Os anos das turmas (#519), lidos do texto de `config/instance.ts` (o Node dos scripts não carrega esse arquivo). */
export function readCohortYears(source) {
  const list = /\bcohorts:\s*\[([^\]]*)\]/.exec(source)?.[1] ?? "";
  const years = [...list.matchAll(/\byear:\s*([0-9]{4})\b/g)].map((match) => Number(match[1])).sort((a, b) => a - b);
  if (years.length === 0) throw new Error("não achei as turmas em config/instance.ts");
  return years;
}

// Turmas declaradas no perfil (#397): a maioria um ano, parte dois, parte nenhum; e a situação de cada ano (em %):
// aprovado, pendente (a fila da coordenação nacional) e recusado.
const academyCountWeights = [20, 70, 10];
const academyStates = ["approved", "pending", "refused"];
const academyStateWeights = [70, 25, 5];

function buildAcademy(years, next) {
  if (years.length === 0) return [];
  const wanted = Math.min(pick(cumulative(academyCountWeights), next()), years.length);
  const chosen = new Set();
  while (chosen.size < wanted) chosen.add(years[Math.floor(next() * years.length)]);
  return [...chosen].sort((a, b) => a - b).map((year) => ({ year, state: academyStates[pick(cumulative(academyStateWeights), next())] }));
}

/** Divide as pessoas 1..N em lotes [de, até] (inclusive). */
export function batchRanges(count, size = 5000) {
  const ranges = [];
  for (let from = 1; from <= count; from += size) ranges.push([from, Math.min(count, from + size - 1)]);
  return ranges;
}

/** Um campo do formato texto do `COPY`: tab, quebra de linha e barra escapados; nulo vira `\N`. */
export function copyField(value) {
  if (value === null || value === undefined) return "\\N";
  return String(value).replaceAll("\\", "\\\\").replaceAll("\t", "\\t").replaceAll("\n", "\\n").replaceAll("\r", "\\r");
}

function copyBlock(table, columns, rows) {
  const body = rows.map((row) => row.map(copyField).join("\t")).join("\n");
  return `create temp table ${table} (${columns}) on commit drop;\ncopy ${table} from stdin;\n${body}${rows.length > 0 ? "\n" : ""}\\.\n`;
}

/**
 * O SQL de um lote: uma transação com `COPY` para tabelas temporárias e `insert ... select ... on conflict do nothing`
 * nas tabelas reais (rodar de novo não duplica). Nome e WhatsApp saem cifrados pelo mesmo código do app, com o contexto
 * (AAD) da própria linha; o texto em claro nunca entra no SQL.
 */
export async function buildBatchSql(people, { crypto, consentVersion }) {
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(consentVersion)) throw new RangeError("consentVersion inválida");
  const peopleRows = [];
  const contactRows = [];
  // A cifra é o custo dominante (3 chamadas por pessoa): em pedaços, em paralelo, sempre na ordem das pessoas.
  for (let start = 0; start < people.length; start += 250) {
    const chunk = people.slice(start, start + 250);
    const done = await Promise.all(
      chunk.map(async (person) => {
        const [nameEnc, whatsappEnc, hmac] = await Promise.all([
          crypto.encrypt(person.name, { table: "profiles", column: "display_name_enc", rowId: person.id }),
          crypto.encrypt(person.whatsapp, { table: "profile_contacts", column: "whatsapp_enc", rowId: person.id }),
          crypto.blindIndex(person.whatsapp),
        ]);
        return { person, nameEnc, whatsappEnc, hmac };
      }),
    );
    for (const { person, nameEnc, whatsappEnc, hmac } of done) {
      peopleRows.push([person.id, person.email, nameEnc, person.municipalityCode, person.districtCode]);
      contactRows.push([person.id, whatsappEnc, hmac]);
    }
  }
  const skillRows = people.flatMap((p) => p.skillIds.map((skillId) => [p.id, skillId]));
  const academyRows = [];
  for (const person of people) {
    for (const { year, state } of person.academy) {
      const [yearHmac, yearEnc] = await Promise.all([
        crypto.academyYearIndex(person.id, year),
        crypto.encrypt(String(year), { table: "profile_academy_years", column: "year_enc", rowId: person.id }),
      ]);
      academyRows.push([person.id, yearHmac, yearEnc, state]);
    }
  }
  const houseRows = people.filter((p) => p.houseKey !== null).map((p) => [p.id, p.houseKey]);
  const teamRows = people.filter((p) => p.teamUnitId !== null).map((p) => [p.id, p.teamUnitId]);
  const parts = ["begin;\n"];
  parts.push(copyBlock("v_people", "id uuid, email text, name_enc text, municipality int, district int", peopleRows));
  parts.push(copyBlock("v_contacts", "id uuid, whatsapp_enc text, whatsapp_hmac text", contactRows));
  parts.push(copyBlock("v_skills", "profile_id uuid, skill_id uuid", skillRows));
  if (houseRows.length > 0) parts.push(copyBlock("v_houses", "profile_id uuid, house_key text", houseRows));
  if (academyRows.length > 0) parts.push(copyBlock("v_academy", "profile_id uuid, year_hmac text, year_enc text, state text", academyRows));
  if (teamRows.length > 0) parts.push(copyBlock("v_teams", "profile_id uuid, unit_id uuid", teamRows));
  parts.push(
    "insert into auth.users (id, email) select id, email from v_people on conflict do nothing;\n",
    `insert into public.profiles (id, display_name_enc, municipality_code, district_code, consent_version, access_status, status)\n  select id, name_enc, municipality, district, '${consentVersion}', 'active', 'active' from v_people on conflict do nothing;\n`,
    `insert into public.consent_acceptances (user_id, version) select id, '${consentVersion}' from v_people on conflict do nothing;\n`,
    "insert into public.profile_contacts (profile_id, whatsapp_enc, whatsapp_hmac) select id, whatsapp_enc, whatsapp_hmac from v_contacts on conflict do nothing;\n",
    "insert into public.profile_skills (profile_id, skill_id) select profile_id, skill_id from v_skills on conflict do nothing;\n",
  );
  if (academyRows.length > 0) {
    parts.push(
      "insert into public.profile_academy_years (profile_id, year_hmac, year_enc, state, decided_at) select profile_id, year_hmac, year_enc, state, case when state <> 'pending' then now() end from v_academy on conflict do nothing;\n",
    );
  }
  if (houseRows.length > 0) {
    parts.push(
      "insert into public.house_members (profile_id, house_key, join_method, accepted_at) select profile_id, house_key, 'self', now() from v_houses on conflict do nothing;\n",
    );
  }
  if (teamRows.length > 0) {
    // A ativação já abriu o vínculo com a unidade do estado, e só pode haver um aberto por perfil: fecha esse (menos o que já
    // é da equipe, para rodar de novo não reabrir nada) e abre o da equipe.
    parts.push(
      "update public.unit_members set left_at = now() from v_teams where unit_members.profile_id = v_teams.profile_id and unit_members.unit_id <> v_teams.unit_id and unit_members.left_at is null;\n",
    );
    parts.push("insert into public.unit_members (profile_id, unit_id) select profile_id, unit_id from v_teams on conflict do nothing;\n");
  }
  parts.push("commit;\n");
  return parts.join("");
}

const volumeTaskGroup = 20;

/**
 * Missões, tarefas e eventos das equipes do volume (#74), depois de todos os lotes: cada 20 membros de uma equipe formam uma
 * missão (o primeiro é o responsável) com uma tarefa para cada um; 1 em cada 4 grupos completos é missão concluída, e
 * também o primeiro grupo completo de 1 em cada 4 equipes (pelo md5 do id), para haver missão concluída quando os perfis se
 * espalham por muitas equipes pequenas (como no CI, com as equipes dos outros E2E). Tudo sai
 * do que já está no banco, com ids derivados (`5eed0001` missões, `5eed0002` tarefas): rodar de novo não duplica, e o evento
 * só é gravado para o que entrou agora.
 */
export function teamWorkSql() {
  return `begin;
create temp table v_work on commit drop as
with members as (
  select m.unit_id, m.profile_id, row_number() over (partition by m.unit_id order by m.profile_id) - 1 as n
  from public.unit_members as m
  join public.units as u on u.id = m.unit_id
  join public.unit_types as t on t.id = u.type_id
  where t.is_team and m.left_at is null and m.profile_id::text like '5eed0000-%'
), grouped as (
  select unit_id, profile_id, n / ${volumeTaskGroup} as k, (n % 10)::int as pos,
    first_value(profile_id) over w as owner_id,
    count(*) over (partition by unit_id, n / ${volumeTaskGroup}) = ${volumeTaskGroup}
      and ((n / ${volumeTaskGroup}) % 4 = 3 or (n / ${volumeTaskGroup} = 0 and get_byte(decode(md5(unit_id::text), 'hex'), 0) % 4 = 0)) as completed
  from members
  window w as (partition by unit_id, n / ${volumeTaskGroup} order by n)
)
select unit_id, k, owner_id, completed,
  ('5eed0001-0000-4000-8000-' || substr(md5(unit_id::text || ':' || k), 1, 12))::uuid as mission_id,
  ('5eed0002-0000-4000-8000-' || substr(profile_id::text, 25))::uuid as task_id,
  case when pos = 0 and not completed then null else profile_id end as assignee_id,
  case
    when completed then case when pos = 9 then 'cancelled' else 'approved' end
    when pos <= 2 then 'todo' when pos <= 4 then 'doing' when pos <= 6 then 'delivered' when pos <= 8 then 'approved'
    else 'cancelled'
  end as status
from grouped;

create temp table v_new_missions (id uuid, unit_id uuid, owner_id uuid, status text) on commit drop;
with inserted as (
  insert into public.team_missions (id, unit_id, title, owner_id, created_by, due_on, status, closed_at)
  select distinct mission_id, unit_id, 'Missão fictícia ' || (k + 1), owner_id, owner_id, date '2027-03-01' + (k % 90)::int,
    case when completed then 'completed' else 'open' end, case when completed then now() end
  from v_work
  on conflict do nothing
  returning id, unit_id, owner_id, status
)
insert into v_new_missions select * from inserted;
insert into public.team_task_events (unit_id, mission_id, event, actor_id)
  select unit_id, id, 'mission_created', owner_id from v_new_missions order by id;

create temp table v_new_tasks (id uuid, mission_id uuid, unit_id uuid, assignee_id uuid, owner_id uuid, status text) on commit drop;
with inserted as (
  insert into public.team_tasks (id, mission_id, unit_id, title, assignee_id, assigned_by, created_by, due_on, status, delivered_at, approved_by, approved_at)
  select task_id, mission_id, unit_id, 'Tarefa fictícia', assignee_id, case when assignee_id is not null then owner_id end, owner_id,
    date '2027-03-01' + (k % 90)::int, status, case when status in ('delivered', 'approved') then now() end,
    case when status = 'approved' then owner_id end, case when status = 'approved' then now() end
  from v_work
  on conflict do nothing
  returning id, mission_id, unit_id, assignee_id, created_by, status
)
insert into v_new_tasks select * from inserted;
insert into public.team_task_events (unit_id, mission_id, task_id, event, actor_id, subject_id)
  select k.unit_id, k.mission_id, k.id, e.event, case when e.by_owner then k.owner_id else k.assignee_id end, k.assignee_id
  from v_new_tasks as k
  cross join lateral (values
    (1, 'task_created', true, true),
    (2, 'task_assigned', true, k.assignee_id is not null),
    (3, 'task_started', false, k.status in ('doing', 'delivered', 'approved')),
    (4, 'task_delivered', false, k.status in ('delivered', 'approved')),
    (5, 'task_approved', true, k.status = 'approved'),
    (6, 'task_cancelled', true, k.status = 'cancelled')
  ) as e(step, event, by_owner, happened)
  where e.happened
  order by k.id, e.step;
insert into public.team_task_events (unit_id, mission_id, event, actor_id)
  select unit_id, id, 'mission_completed', owner_id from v_new_missions where status = 'completed' order by id;
commit;
`;
}

/**
 * Atividades da Nacional, do estado, de casa e para uma pessoa só (#527), com as respostas de 1 em cada 10 perfis. Ids
 * derivados e sem sorteio. A trilha (`activity_events`) fica de fora: não entra nas leituras medidas e é só-inserção.
 */
export function activitiesSql() {
  return `begin;
create temp table v_vol on commit drop as
select p.id, substring(u.email from 'vol-([0-9]+)@')::int as n
from public.profiles as p join auth.users as u on u.id = p.id
where p.id::text like '5eed0000-%';

create temp table v_act on commit drop as
with root as (select id from public.units where parent_id is null),
     sp as (select id from public.units where path = 'br.sp'::extensions.ltree),
     targets as (
       select 'nacional' as kind, k, root.id as unit_id, null::text as house_key, null::uuid as assignee_id from root, generate_series(0, 19) as k
       union all
       select 'estado', k, sp.id, null, null from sp, generate_series(0, 19) as k
       union all
       select 'casa:' || h.key, k, sp.id, h.key, null from sp, public.houses as h, generate_series(0, 9) as k
       union all
       select 'pessoa:' || v.n, 1, sp.id, m.house_key, v.id
       from sp, v_vol as v
       join public.house_members as m on m.profile_id = v.id and m.left_at is null and m.accepted_at is not null
       where v.n % 100 = 1
     )
select ('5eed0003-0000-4000-8000-' || substr(md5(kind || ':' || k), 1, 12))::uuid as id, kind, k::int as k, unit_id, house_key, assignee_id,
  case when assignee_id is null and k % 20 = 0 then 'cancelled' when assignee_id is null and k % 20 < 4 then 'closed' else 'open' end as status
from targets;

insert into public.activities (id, unit_id, house_key, assignee_id, title, due_on, status, closed_at)
select id, unit_id, house_key, assignee_id, 'Atividade fictícia ' || (k + 1), date '2027-03-01' + (k % 90), status,
  case when status <> 'open' then now() end
from v_act
on conflict do nothing;

insert into public.activity_responses (activity_id, profile_id, status, refusal_reason, delivered_at, approved_at)
select r.activity_id, r.profile_id, r.status, case when r.status = 'refused' then 'no_time' end,
  case when r.status in ('delivered', 'approved') then now() end, case when r.status = 'approved' then now() end
from (
  select a.id as activity_id, v.id as profile_id, (array['doing', 'delivered', 'approved'])[1 + (v.n / 10) % 3] as status
  from v_act as a
  join v_vol as v on (v.n + a.k) % 10 = 0
  where a.assignee_id is null
    and (a.house_key is null or exists (
      select 1 from public.house_members as m where m.profile_id = v.id and m.left_at is null and m.house_key = a.house_key))
  union all
  select a.id, a.assignee_id, 'refused'
  from v_act as a join v_vol as v on v.id = a.assignee_id
  where v.n % 200 = 1
) as r
on conflict do nothing;
commit;
`;
}

/**
 * Apaga só o que é deste seed: o trabalho das equipes do volume e as contas (o `on delete cascade` leva perfis, habilidades,
 * contatos e vínculos). A trilha das missões é só-inserção: o gatilho é desligado e religado na mesma transação, o que só o
 * dono da tabela faz, e este script só roda no banco local.
 * A garantia real de que isso não alcança um servidor é a trava de só-local (`assertLocalTarget`), chamada antes pelo
 * script: não reutilize este SQL fora dele (a exceção é o spec do volume, que roda no contêiner do banco local ou do CI).
 */
export function cleanSql() {
  return `begin;
alter table public.team_task_events disable trigger team_task_events_append_only;
delete from public.team_task_events where mission_id::text like '5eed0001-%';
alter table public.team_task_events enable trigger team_task_events_append_only;
delete from public.team_tasks where mission_id::text like '5eed0001-%';
delete from public.team_missions where id::text like '5eed0001-%';
delete from public.activities where id::text like '5eed0003-%';
delete from auth.users where email like 'vol-%@${volumeEmailDomain}';
commit;
`;
}
