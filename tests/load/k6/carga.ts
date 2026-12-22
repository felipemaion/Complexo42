// Carga do Complexo42 (#75). Um script, quatro cenários: -e CENARIO=esperado|pico|alem|soak -e ALVO=<origem>.
// Os formulários vão como num navegador sem JavaScript (res.submitForm), pelas mesmas server actions do app.
// Sessões prontas em sessoes.json (scripts/carga-usuarios.mjs), para não passar pelo login nem pelo Turnstile.
import { check } from "k6";
import { SharedArray } from "k6/data";
import exec from "k6/execution";
import http, { type RefinedResponse, type ResponseType } from "k6/http";
import { alvoPermitido } from "../alvo.ts";
import { CENARIOS, type Nome } from "../cenarios.ts";

type Sessao = { papel: "membro" | "gestor" | "novo"; cookies: Record<string, string>; habilidades?: string[] };

const ALVO = alvoPermitido(__ENV.ALVO, { staging: __ENV.STAGING_HOST, confirmaStaging: __ENV.CONFIRMO_STAGING });
const cenario = CENARIOS[(__ENV.CENARIO ?? "esperado") as Nome];
if (!cenario) throw new Error("CENARIO tem de ser esperado, pico, alem ou soak");

const sessoes = new SharedArray("sessoes", () => JSON.parse(open("../sessoes.json")) as Sessao[]);

export const options = { scenarios: cenario.scenarios, thresholds: cenario.thresholds };

// Um usuário por VU: dividir a sessão entre VUs faria o rotativo do refresh token derrubá-la.
function entra(papel: Sessao["papel"], indice: number): void {
  const doPapel = sessoes.filter((s) => s.papel === papel);
  const sessao = doPapel[indice % doPapel.length];
  if (!sessao) throw new Error(`sem sessão de ${papel}: rode scripts/carga-usuarios.mjs preparar`);
  const jar = http.cookieJar();
  for (const [nome, valor] of Object.entries(sessao.cookies)) jar.set(ALVO, nome, valor);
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
  entra("membro", exec.vu.idInTest);
  abre(PAGINAS[exec.scenario.iterationInTest % PAGINAS.length]!);
}

export function busca(): void {
  // O banco deixa cada pessoa fazer 60 buscas por hora: as buscas giram entre os gestores preparados.
  entra("gestor", exec.scenario.iterationInTest);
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
}

export function cadastra(): void {
  // Cada iteração usa uma pessoa nova; acabadas as sessões, a iteração é pulada e contada à parte.
  const novos = sessoes.filter((s) => s.papel === "novo");
  const i = exec.scenario.iterationInTest;
  if (i >= novos.length) return;
  entra("novo", i);
  const aceito = envia(abre("/termo"), "accepted", { accepted: "on" }, "aceite do termo");
  check(aceito, { "termo aceito": (r) => r.status === 200 && !r.url.endsWith("/termo") });
  const salvo = envia(
    abre("/conta/dados"),
    "displayName",
    { displayName: `Pessoa Ficticia ${i}`, whatsapp: `+55119${String(70_000_000 + i)}`, stateCode: "35", municipalityCode: "3550308" },
    "salva o perfil",
  );
  check(salvo, { "perfil salvo": (r) => r.status === 200 && (r.url.includes("salvo=1") || r.url.endsWith("/espera")) });
}
