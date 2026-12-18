// Links das redes (#742, ADR 0027): a pessoa informa o link do perfil em cada rede pedida e o líder confere à mão. Aqui só
// a regra pura do link e a leitura do formulário; nada é buscado.

/** Uma rede da config: a chave (espelhada no banco), o rótulo e os hosts aceitos. */
export type LinkNetwork = { key: string; label: string; hosts: readonly string[] };
export type LinkReturnReason = "photo_differs" | "handle_differs" | "link_broken" | "other";

const linkMaxLength = 300;

/**
 * A mesma regra do link do curso (ADR 0026 §4 e 0027 §2): `https://`, sem espaço, até 300 caracteres, e o host ancorado
 * logo depois de `https://`, seguido só de porta, `/`, `?`, `#` ou fim. Recusa `rede.com.golpe…` e `rede.com@golpe…` e
 * aceita o `@` no caminho (`tiktok.com/@perfil`).
 */
export function linkOnHosts(url: string, hosts: readonly string[]): boolean {
  if (url.length > linkMaxLength || /\s/.test(url)) return false;
  const host = /^https:\/\/([A-Za-z0-9.-]+)(?::[0-9]+)?(?:[/?#]|$)/.exec(url)?.[1]?.toLowerCase();
  return host !== undefined && hosts.includes(host);
}

/**
 * Lê os campos `link_<rede>` das redes pedidas. Campo vazio fica de fora (salvar aos poucos pode; entregar exige todos,
 * no banco). Rede não pedida é ignorada. Sem nenhum link preenchido, é inválido.
 */
export function parseActivityLinks(
  input: Readonly<Record<string, string | undefined>>,
  requested: readonly string[],
  networks: readonly LinkNetwork[],
): { ok: true; links: Record<string, string> } | { ok: false; invalid: string[] } {
  const links: [string, string][] = [];
  const invalid: string[] = [];
  for (const key of requested) {
    const value = (input[`link_${key}`] ?? "").trim();
    if (value === "") continue;
    const network = networks.find((n) => n.key === key);
    if (network && linkOnHosts(value, network.hosts)) links.push([key, value]);
    else invalid.push(key);
  }
  if (invalid.length > 0 || links.length === 0) return { ok: false, invalid };
  return { ok: true, links: Object.fromEntries(links) };
}

/**
 * O contexto da cifra é a linha (ADR 0027 §2): um link copiado de outra linha não decifra. Separado por `_`, que a cifra
 * aceita no id da linha e que não aparece no uuid nem na chave da rede.
 */
export function linkCipherRow(activityId: string, profileId: string, network: string): string {
  return `${activityId}_${profileId}_${network}`;
}

/**
 * "Usar os do meu perfil" (ADR 0027 §2): para cada rede pedida, o primeiro link do próprio perfil no host dela. Só
 * preenche o formulário no navegador; nada vai do perfil para a atividade sem a pessoa enviar.
 */
export function profileLinksFor(profileLinks: readonly string[], requested: readonly string[], networks: readonly LinkNetwork[]): Record<string, string> {
  const pairs: [string, string][] = [];
  for (const key of requested) {
    const network = networks.find((n) => n.key === key);
    const link = network && profileLinks.find((url) => linkOnHosts(url, network.hosts));
    if (link) pairs.push([key, link]);
  }
  return Object.fromEntries(pairs);
}
