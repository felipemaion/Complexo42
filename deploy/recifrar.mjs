// Recifra os dados do banco na rotação da FIELD_ENCRYPTION_KEY (#50, ADR 0003 §3). Roda DENTRO do container do app, pelo
// `deploy/recifrar-banco.sh` (`docker exec -i <app> node --input-type=module -e "$(cat recifrar.mjs)" <modo>`): é lá que
// estão as chaves. Texto claro e chave nunca saem deste processo; entram e saem só valores cifrados.
//
// Modos:
//   catalogo                              as colunas cifradas, em JSON
//   consulta-recifrar, consulta-conferir  o SQL que lê os valores (para o psql do container do banco)
//   recifrar                              lê as linhas da consulta e escreve o SQL que grava, em lotes
//   conferir                              lê as linhas da consulta, decifra cada valor e conta por coluna
// Saídas: 0 ok, 1 ambiente ou entrada inválida, 2 modo desconhecido, 3 há valor a recifrar ou ilegível.
//
// Mesma conta de `src/server/crypto/field.ts` (a imagem não traz o código-fonte); `tests/recifrar.test.ts` prova que um lê
// o que o outro grava e que o catálogo cobre toda coluna `_enc` das migrations.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";

const LOTE_LINHAS = 500;
const LOTE_BYTES = 8 * 1024 * 1024; // as fotos têm dezenas de KB cada

/** `id`: coluna uuid que acha a linha. `linha`: SQL do id que entra no AAD. `aad`: "tabela.coluna" do AAD. */
const col = (tabela, coluna, id, linha = id, aad = `${tabela}.${coluna}`) => ({ tabela, coluna, id, linha, aad });
// A trilha da série (#762) prende a linha ao vínculo de casa, mas o AAD leva o id da pessoa.
const PESSOA_DO_VINCULO = "(select h.profile_id from public.house_members as h where h.id = house_member_id)";
const CATALOGO = [
  col("profiles", "display_name_enc", "id"),
  col("profiles", "neighborhood_enc", "id"),
  col("profile_contacts", "whatsapp_enc", "profile_id"),
  col("profile_contacts", "social_links_enc", "profile_id"),
  col("profile_background", "education_level_enc", "profile_id"),
  col("profile_background", "education_detail_enc", "profile_id"),
  col("profile_background", "occupation_enc", "profile_id"),
  col("profile_photos", "photo_enc", "profile_id"),
  col("profile_academy_years", "year_enc", "profile_id"),
  col("questionnaire_results", "totem_enc", "profile_id"),
  col("questionnaire_results", "scores_enc", "profile_id"),
  col("questionnaire_results", "answers_enc", "profile_id"),
  col("house_analysis_requests", "answers_enc", "id", "profile_id"),
  col("badge_images", "image_enc", "badge_id"),
  col("portfolio_items", "url_enc", "id"),
  col("messages", "body_enc", "id"),
  // A mensagem retida por denúncia guarda a cifra da mensagem como estava: o AAD continua sendo o de `messages`.
  col("message_retained", "body_enc", "message_id", "message_id", "messages.body_enc"),
  col("activity_response_links", "url_enc", "activity_id", "activity_id || '_' || profile_id || '_' || network"),
  col("series_trail_items", "analysis_enc", "house_member_id", PESSOA_DO_VINCULO),
  col("series_trail_links", "url_enc", "house_member_id", `${PESSOA_DO_VINCULO} || '_' || network`),
];

class Falha extends Error {}

function decodeKey(texto) {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(texto)) return null;
  const bytes = Buffer.from(texto, "base64");
  return bytes.length === 32 && bytes.toString("base64") === texto ? bytes : null;
}

/** As mesmas regras de `src/server/env.ts`. A mensagem diz a variável, nunca o valor. */
function lerChaves(env) {
  const atual = Number(env.FIELD_ENCRYPTION_KEY_VERSION || "1");
  if (!Number.isInteger(atual) || atual < 1 || atual > 999) throw new Falha("FIELD_ENCRYPTION_KEY_VERSION inválida");
  const chave = decodeKey(env.FIELD_ENCRYPTION_KEY ?? "");
  if (!chave) throw new Falha("FIELD_ENCRYPTION_KEY ausente ou inválida");
  const chaves = new Map([[atual, chave]]);
  for (const item of env.FIELD_ENCRYPTION_PREVIOUS_KEYS ? env.FIELD_ENCRYPTION_PREVIOUS_KEYS.split(",") : []) {
    const partes = /^v([1-9]\d{0,2}):(.+)$/.exec(item.trim());
    const antiga = partes ? decodeKey(partes[2]) : null;
    const versao = Number(partes?.[1]);
    if (!antiga || chaves.has(versao) || versao > atual) throw new Falha("FIELD_ENCRYPTION_PREVIOUS_KEYS inválida");
    chaves.set(versao, antiga);
  }
  return { atual, chaves };
}

const versaoDe = (valor) => Number(/^v([1-9]\d{0,2})\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/.exec(valor)?.[1] ?? 0);

/** O texto claro (bytes), ou null se não houver a chave da versão ou o valor não for íntegro nesta linha. */
function decifrar({ chaves }, valor, aad) {
  const chave = chaves.get(versaoDe(valor));
  if (!chave) return null;
  const [, iv, corpo] = valor.split(".");
  const bytes = Buffer.from(corpo, "base64url");
  try {
    const d = createDecipheriv("aes-256-gcm", chave, Buffer.from(iv, "base64url"), { authTagLength: 16 });
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(bytes.subarray(-16));
    return Buffer.concat([d.update(bytes.subarray(0, -16)), d.final()]);
  } catch {
    return null;
  }
}

function cifrar({ atual, chaves }, claro, aad) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chaves.get(atual), iv, { authTagLength: 16 });
  c.setAAD(Buffer.from(aad));
  return `v${atual}.${iv.toString("base64url")}.${Buffer.concat([c.update(claro), c.final(), c.getAuthTag()]).toString("base64url")}`;
}

/** Uma leitura só, com todas as colunas. Antes, recusa coluna cifrada que o catálogo não conhece. */
function consulta(atual, soAntigos) {
  const conhecidas = CATALOGO.map((c) => `'public.${c.tabela}.${c.coluna}'`).join(", ");
  const partes = CATALOGO.map((c, i) => {
    const filtro = soAntigos ? ` and ${c.coluna} not like 'v${atual}.%'` : "";
    return `select ${i}, ${c.id}::text, (${c.linha})::text, ${c.coluna} from public.${c.tabela} where ${c.coluna} is not null${filtro}`;
  });
  return `do $$
declare fora text;
begin
  select string_agg(c.table_schema || '.' || c.table_name || '.' || c.column_name, ', ') into fora
  from information_schema.columns as c join information_schema.tables as t using (table_schema, table_name)
  where t.table_type = 'BASE TABLE' and c.table_schema in ('public', 'app') and c.column_name like '%\\_enc'
    and c.table_schema || '.' || c.table_name || '.' || c.column_name not in (${conhecidas});
  if fora is not null then raise exception 'coluna cifrada fora do catálogo do recifrar.mjs: %', fora; end if;
end $$;
copy (${partes.join("\nunion all ")}) to stdout;
`;
}

/** As linhas da consulta: índice no catálogo, id, id do AAD e valor, separados por tabulação. */
async function* linhas() {
  for await (const texto of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    const [indice, id, linha, valor, ...resto] = texto.split("\t");
    const alvo = CATALOGO[Number(indice)];
    if (!alvo || !/^[0-9a-f-]{36}$/.test(id ?? "") || !linha || valor === undefined || resto.length) throw new Falha("linha inesperada na leitura do banco");
    yield { alvo, id, valor, aad: `${alvo.aad}.${linha}` };
  }
}

/**
 * Um lote, uma transação. Sem gatilhos (`replica`): recifrar não é edição da pessoa, e o gatilho de `questionnaire_results`
 * apagaria as respostas ao ver o totem mudar. Os CHECKs continuam valendo. O valor antigo no `where` protege a edição que
 * a pessoa fizer no meio: o app já grava com a chave nova.
 */
function sqlDoLote({ tabela, coluna, id }, trocas) {
  return `begin;
set local session_replication_role = replica;
create temp table lote (id uuid, antigo text, novo text) on commit drop;
copy lote from stdin;
${trocas.join("\n")}
\\.
update public.${tabela} as d set ${coluna} = l.novo from lote as l where d.${id} = l.id and d.${coluna} = l.antigo;
commit;
`;
}

async function recifrar(chaveiro) {
  const ilegiveis = new Map();
  let alvo = null, trocas = [], bytes = 0;
  const gravar = async () => {
    if (trocas.length && !process.stdout.write(sqlDoLote(alvo, trocas))) await once(process.stdout, "drain");
    trocas = [];
    bytes = 0;
  };
  process.stdout.write("set lock_timeout = '10s';\n");
  for await (const { alvo: este, id, valor, aad } of linhas()) {
    if (este !== alvo || trocas.length >= LOTE_LINHAS || bytes >= LOTE_BYTES) await gravar();
    alvo = este;
    const claro = decifrar(chaveiro, valor, aad);
    if (!claro) {
      const nome = `${este.tabela}.${este.coluna}`;
      ilegiveis.set(nome, (ilegiveis.get(nome) ?? 0) + 1);
      continue;
    }
    const novo = cifrar(chaveiro, claro, aad);
    // A volta é conferida antes de gravar: o valor antigo só sai do banco se o novo já se prova legível.
    if (!decifrar(chaveiro, novo, aad)?.equals(claro)) throw new Falha("o valor recifrado não se lê de volta");
    trocas.push(`${id}\t${valor}\t${novo}`);
    bytes += valor.length * 2;
  }
  await gravar();
  for (const [nome, n] of ilegiveis) process.stderr.write(`ilegíveis, mantidos como estavam: ${nome}: ${n}\n`);
  return ilegiveis.size ? 3 : 0;
}

async function conferir(chaveiro) {
  const contas = new Map(CATALOGO.map((c) => [c, { atual: 0, antigos: 0, ilegiveis: 0 }]));
  for await (const { alvo, valor, aad } of linhas()) {
    const conta = contas.get(alvo);
    if (!decifrar(chaveiro, valor, aad)) conta.ilegiveis += 1;
    else if (versaoDe(valor) === chaveiro.atual) conta.atual += 1;
    else conta.antigos += 1;
  }
  let falta = false;
  for (const [c, n] of contas) {
    if (n.antigos || n.ilegiveis) falta = true;
    process.stdout.write(`${c.tabela}.${c.coluna}: ${n.atual} na v${chaveiro.atual}, ${n.antigos} a recifrar, ${n.ilegiveis} ilegíveis\n`);
  }
  return falta ? 3 : 0;
}

const modos = {
  catalogo: () => void process.stdout.write(`${JSON.stringify(CATALOGO)}\n`),
  "consulta-recifrar": () => void process.stdout.write(consulta(lerChaves(process.env).atual, true)),
  "consulta-conferir": () => void process.stdout.write(consulta(lerChaves(process.env).atual, false)),
  recifrar: () => recifrar(lerChaves(process.env)),
  conferir: () => conferir(lerChaves(process.env)),
};

const modo = Object.entries(modos).find(([nome]) => nome === process.argv.at(-1))?.[1];
if (!modo) {
  process.stderr.write("recifrar: modo desconhecido\n");
  process.exitCode = 2;
} else {
  try {
    process.exitCode = (await modo()) ?? 0;
  } catch (erro) {
    // Só a mensagem fixa: erro inesperado poderia trazer parte do valor.
    process.stderr.write(`recifrar: ${erro instanceof Falha ? erro.message : "falha inesperada"}\n`);
    process.exit(1);
  }
}
