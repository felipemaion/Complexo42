// Carga do Complexo42 (#75). Um script, quatro cenários: -e CENARIO=esperado|pico|alem|soak -e ALVO=<origem>.
// Os formulários vão como num navegador sem JavaScript (res.submitForm), pelas mesmas server actions do app.
// Sessões prontas em sessoes.json (scripts/carga-usuarios.mjs), para não passar pelo login nem pelo Turnstile.
import { check } from "k6";
import { SharedArray } from "k6/data";
import exec from "k6/execution";
import http, { type RefinedResponse, type ResponseType } from "k6/http";
import { alvoPermitido, ehAmbienteDeTestes, ehLocal, nomeDoCenario } from "../alvo.ts";
import { CENARIOS, type Nome, novosNecessarios, telefone } from "../cenarios.ts";

type Sessao = { id: string; papel: "membro" | "gestor" | "novo"; cookies: Record<string, string>; habilidades?: string[] };

const ALVO = alvoPermitido(__ENV.ALVO, { staging: __ENV.STAGING_HOST, confirmaStaging: __ENV.CONFIRMO_STAGING });
const cenario = CENARIOS[nomeDoCenario(__ENV.CENARIO, ALVO) as Nome];
if (!cenario) throw new Error("CENARIO tem de ser fumaca, esperado, pico, alem ou soak");

const sessoes = new SharedArray("sessoes", () => JSON.parse(open("../sessoes.json")) as Sessao[]);

export const options = { scenarios: cenario.scenarios, thresholds: cenario.thresholds };

// Sem as contas novas, o cadastro não rodaria e o cenário passaria verde sem medi-lo.
export function setup(): void {
  // Antes de qualquer carga: fora do local, o alvo tem de se mostrar um ambiente de testes.
  if (!ehLocal(ALVO)) {
    const res = http.get(`${ALVO}/entrar`, { redirects: 0 });
    if (!ehAmbienteDeTestes(res.status, res.headers)) throw new Error(`recusado: ${ALVO}/entrar não se declara ambiente de testes (noindex)`);
  }
  const tem = sessoes.filter((s) => s.papel === "novo").length;
  const precisa = novosNecessarios(cenario!);
  if (tem < precisa) throw new Error(`o cenário pede ${precisa} contas novas e há ${tem}: preparar --novos ${precisa}`);
}

// Cada VU guarda os cookies que o app renovou (o k6 zera o pote a cada iteração): repor os do arquivo depois de 1 h
// mandaria um token vencido, e um refresh token já usado, em toda página.
const renovados = new Map<string, Record<string, string>>();

function comSessao(papel: Sessao["papel"], indice: number, fluxo: () => void): void {
  const doPapel = sessoes.filter((s) => s.papel === papel);
  const sessao = doPapel[indice % doPapel.length];
  if (!sessao) throw new Error(`sem sessão de ${papel}: rode scripts/carga-usuarios.mjs preparar`);
  const jar = http.cookieJar();
  for (const [nome, valor] of Object.entries(renovados.get(sessao.id) ?? sessao.cookies)) jar.set(ALVO, nome, valor);
  fluxo();
  const agora = Object.entries(jar.cookiesForURL(ALVO)).map(([nome, valores]) => [nome, valores[0]!]);
  if (agora.length > 0) renovados.set(sessao.id, Object.fromEntries(agora));
}

function abre(caminho: string, nome = caminho) {
  const res = http.get(`${ALVO}${caminho}`, { tags: { name: nome } });
  // Desviado (/entrar, /termo, /espera) não é a página pedida: é erro, não página rápida.
  check(res, { [`${nome} abre`]: (r) => r.status === 200 && r.url.replace(ALVO, "").split("?")[0] === caminho });
  return res;
}

// As server actions só leem o envio sem JavaScript em multipart, e o `submitForm` do k6 manda urlencoded: o corpo é
// montado aqui, com os campos que o navegador mandaria do formulário que tem `marcador` (o primeiro form da página é
// o de sair).
function envia(pagina: RefinedResponse<ResponseType | undefined>, marcador: string, campos: Record<string, string>, nome: string) {
  const form = pagina.html().find(`form:has([name="${marcador}"])`).first();
  const partes: [string, string][] = [];
  for (const campo of form.find("input, select, textarea").toArray()) {
    const chave = campo.attr("name");
    if (!chave || chave in campos) continue;
    const tipo = campo.attr("type");
    if ((tipo === "checkbox" || tipo === "radio") && campo.attr("checked") === undefined) continue;
    partes.push([chave, String(campo.val() ?? "")]);
  }
  partes.push(...Object.entries(campos));
  const limite = "----carga42";
  const corpo = partes.map(([k, v]) => `--${limite}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join("");
  return http.post(pagina.url, `${corpo}--${limite}--\r\n`, {
    headers: { Origin: ALVO, "Content-Type": `multipart/form-data; boundary=${limite}` },
    tags: { name: nome },
  });
}

const PAGINAS = ["/inicio", "/tarefas", "/conta/habilidades", "/mensagens"];

export function navega(): void {
  comSessao("membro", exec.vu.idInTest, () => {
    abre(PAGINAS[exec.scenario.iterationInTest % PAGINAS.length]!);
  });
}

export function busca(): void {
  // O banco deixa cada pessoa fazer 60 buscas por hora: as buscas giram entre os gestores preparados.
  comSessao("gestor", exec.scenario.iterationInTest, () => {
    const tela = abre("/coordenacao/pessoas");
    const habilidades = sessoes.find((x) => x.papel === "gestor")?.habilidades ?? [];
    const habilidade = habilidades[exec.scenario.iterationInTest % habilidades.length];
    if (!habilidade) throw new Error("sem habilidades na sessão do gestor: refaça o preparar");
    const res = envia(tela, "atual", { h: habilidade }, "busca por habilidade");
    // Volta por redirecionamento para ?h=…, com as pessoas listadas (ou o aviso de que não há ninguém).
    check(res, {
      "busca responde": (r) => r.status === 200 && (r.html().find('input[name="pessoa"]').size() > 0 || /Ninguém/.test(r.html().find('[role="status"]').text())),
    });
    abre("/coordenacao/mapa");
  });
}

export function cadastra(): void {
  // Cada iteração usa uma pessoa nova; o setup() já conferiu que há contas. A iteração a mais que o k6 às vezes
  // dispara no último instante não tem quem cadastrar.
  const i = exec.scenario.iterationInTest;
  if (i >= sessoes.filter((s) => s.papel === "novo").length) return;
  comSessao("novo", i, () => {
    const aceito = envia(abre("/termo"), "accepted", { accepted: "on" }, "aceite do termo");
    check(aceito, { "termo aceito": (r) => r.status === 200 && !r.url.endsWith("/termo") });
    const salvo = envia(
      abre("/conta/dados"),
      "displayName",
      { displayName: `Pessoa Ficticia ${i}`, whatsapp: telefone(i), stateCode: "35", municipalityCode: "3550308" },
      "salva o perfil",
    );
    check(salvo, { "perfil salvo": (r) => r.status === 200 && (r.url.includes("salvo=1") || r.url.endsWith("/espera")) });
  });
}
