import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { COORDINATION_PATH } from "@/modules/access";
import { sessionHouseClient } from "@/modules/houses";
import { ScopeAllLink, scopeForPath, scopeParam } from "@/modules/navigation";
import { readCoordinationScopes, readSubtreeUnitIds } from "@/modules/navigation/server";
import { coordinationOverview, readDeliveredTasks, readOpenWork } from "@/modules/team-work";
import { filterTeams, pageOf, readManagedTeams, readManagerPaths, readTeamSwapQueue } from "@/modules/teams";
import { decryptField } from "@/server/crypto";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, fieldClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { createTeamAction } from "./actions";
import { SwapRequests } from "./swap-requests";
import { TeamList, TeamPager, TeamSearch } from "./team-list";

export const metadata: Metadata = { title: instance.teams.title };

const PAGE_SIZE = 20;
const errorKeys = ["invalid", "forbidden", "not_member", "failed"] as const;

// Equipes da coordenação (#28, #29): achar, abrir e, no fim, criar (#675). Quem não tem papel de monitor ou gestor recebe 404. Conforto, não
// segurança (R15): `create_team` e as demais funções conferem o escopo no banco.
export default async function TeamsPage({ searchParams }: Readonly<{ searchParams: Promise<{ erro?: string; ok?: string; troca?: string; "troca-erro"?: string; q?: string; pagina?: string; escopo?: string }> }>) {
  const { user, client: authClient } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const managed = await readManagedTeams(client, user.id);
  if (managed.parents.length === 0 && managed.teams.length === 0) notFound();
  const query = await searchParams;
  // O recorte do escopo (#661) só estreita o que a pessoa já alcança; casa não tem equipes.
  const scope = scopeForPath(await readCoordinationScopes(authClient, user.id), "/coordenacao/equipes", query.escopo);
  const within = scope ? await readSubtreeUnitIds(client, scope.unitId) : null;
  const inScope = <T extends { id: string }>(items: T[]) => (within ? items.filter((item) => within.has(item.id)) : items);
  const parents = inScope(managed.parents);
  const teams = inScope(managed.teams);
  const escopo = within && scope ? scopeParam(scope.href) : null;
  // Os pedidos de troca de equipe (#607) só para quem decide: a gestão (manager), não o monitor.
  const decides = (await readManagerPaths(client, user.id)).length > 0;
  const fullQueue = decides ? await readTeamSwapQueue(client, decryptField) : null;
  // No recorte, pela equipe atual de quem pede: um pedido que só chega a uma equipe daqui aparece na união.
  const teamIds = new Set(teams.map((team) => team.id));
  const swapQueue = within && fullQueue ? fullQueue.filter((item) => teamIds.has(item.fromTeamId)) : fullQueue;
  // Com pedido aguardando (ou falha ao ler), a seção vem no topo: no celular, a lista de equipes a empurraria para longe.
  const swapFirst = decides && (swapQueue === null || swapQueue.length > 0);
  const swapSection = decides && <SwapRequests queue={swapQueue} teams={teams} done={query.troca} error={query["troca-erro"]} escopo={escopo} />;
  const search = typeof query.q === "string" ? query.q.trim().slice(0, 80) : "";
  const shown = filterTeams(teams, search);
  // A ordem (quem tem entrega para aprovar primeiro) vale para a lista inteira; os números, só para a página (#677).
  const delivered = await readDeliveredTasks(client, shown.map((team) => team.id));
  const paged = pageOf(coordinationOverview(shown, [], delivered ?? [], user.id), query.pagina, PAGE_SIZE);
  // Falha: a lista segue sem os números.
  const work = await readOpenWork(client, paged.items.map((team) => team.id));
  const rows = coordinationOverview(paged.items, work?.missions ?? [], work?.tasks ?? [], user.id);
  const text = instance.teams;
  const error = errorKeys.find((key) => key === query.erro);
  return (
    <PageShell width="wide">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      {escopo && <ScopeAllLink href="/coordenacao/equipes" />}
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[error]}
        </p>
      )}
      {query.ok === "arquivada" && (
        <p role="status" className={noticeClass("success")}>
          {text.done.archived}
        </p>
      )}
      {swapFirst && swapSection}
      <section aria-labelledby="teams-list" className="flex flex-col gap-3">
        <h2 id="teams-list" className="text-xl font-bold">
          {text.listTitle}
        </h2>
        {teams.length === 0 ? (
          <p className="text-lg text-ink-muted">{text.empty}</p>
        ) : (
          <>
            <TeamSearch query={search} found={shown.length} escopo={escopo} />
            <TeamPager label={text.pagerTopLabel} page={paged.page} pages={paged.pages} query={search} escopo={escopo} />
            {rows.length > 0 && <TeamList teams={rows} counts={work !== null} />}
            <TeamPager label={text.pagerLabel} page={paged.page} pages={paged.pages} query={search} escopo={escopo} />
          </>
        )}
      </section>
      {parents.length === 0 ? (
        <p className={noticeClass("info")}>{text.parentsEmpty}</p>
      ) : (
        // Raro: recolhido no fim da lista; envio recusado volta aberto.
        <details className="max-w-xl" open={Boolean(error)} data-testid="new-team">
          <summary className={`${buttonClass("secondary", "md")} w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
            <span aria-hidden="true">+</span>
            {text.createTitle}
          </summary>
          <form action={createTeamAction} aria-label={text.createTitle} className={`${cardClass()} mt-3`}>
            <div className="flex flex-col gap-2">
              <label htmlFor="team-parent" className="text-lg font-bold">
                {text.parentLabel}
              </label>
              <select id="team-parent" name="pai" required className={fieldClass()}>
                {parents.map((parent) => (
                  <option key={parent.id} value={parent.id}>
                    {parent.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor="team-name" className="text-lg font-bold">
                {text.nameLabel}
              </label>
              <input id="team-name" name="nome" type="text" required minLength={2} maxLength={80} autoComplete="off" className={fieldClass()} />
            </div>
            <button type="submit" className={buttonClass("primary", "md")}>
              {text.createButton}
            </button>
          </form>
        </details>
      )}
      {!swapFirst && swapSection}
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.backLink}
      </Link>
    </PageShell>
  );
}
