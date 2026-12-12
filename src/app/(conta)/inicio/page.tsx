import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { instance } from "@config/instance";
import { isNationalPending, readMyActivities } from "@/modules/activities";
import { coordinationViewDeps, NewsSection, OwnHouse, readMemberTotems, readNewsFeed, readOwnHouseCard, sessionHouseClient } from "@/modules/houses";
import { totemName } from "@/modules/questionnaire";
import { readMyTasks, readMyTeams, teamDigest } from "@/modules/team-work";
import { log } from "@/server/log";
import { firstName, loadOwnProfile, needsFullNameNotice, SocialLinkList } from "@/modules/profiles";
import { PROFILE_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, noticeClass, PageShell } from "@/modules/ui";
import { NationalCard } from "./national";
import { readMyTeamSwap } from "@/modules/teams";
import { HomeTeams } from "./teams";

export const metadata: Metadata = { title: instance.auth.signedInTitle };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

// Página inicial de quem entrou (#9): o dia a dia, com as equipes e as tarefas abertas primeiro (#540). A configuração
// da conta fica na aba Conta, e Tarefas, Casa e Coordenação têm aba própria: aqui ficam só os atalhos sem aba. Sem perfil ainda, vai direto para o
// formulário (#12). O e-mail mascarado fica só no cabeçalho.
export default async function SignedInHome({ searchParams }: Props) {
  // A página também confere (o layout e a página renderizam em paralelo); `cache` evita repetir.
  const { user, client } = await requireUserClient();
  const own = await loadOwnProfile(client, user.id);
  if (!own) redirect(PROFILE_PATH);
  const params = await searchParams;
  const saved = params.salvo === "1";
  const text = instance.auth;
  const deps = coordinationViewDeps();
  const houseClient = await sessionHouseClient();
  // Novidades (#307): as publicadas para o nível da pessoa e o cartão da janela de troca, quando aberta.
  // A troca de equipe (#607): o aviso da janela aberta ou do pedido aguardando, com o link; sem leitura, nada.
  const [newsFeed, myTasks, myTeams, myActivities, mySwap] = houseClient
    ? await Promise.all([
        readNewsFeed(houseClient),
        readMyTasks(houseClient, user.id, { openOnly: true }),
        readMyTeams(houseClient, user.id),
        readMyActivities(houseClient),
        readMyTeamSwap(houseClient),
      ])
    : [[], null, null, null, null];
  const swap = mySwap?.ok ? mySwap.swap : null;
  const swapNote = swap?.request?.status === "pending" ? "pending" : swap?.windowOpen && swap.team ? "open" : null;
  // Sem a leitura das tarefas ou das equipes, o bloco avisa a falha em vez de dizer que não há equipe.
  const teams = myTasks && myTeams ? teamDigest(myTeams, myTasks) : null;
  const houseCard = houseClient && await readOwnHouseCard(houseClient, user.id, { crypto: deps.crypto, questionnaire: deps.questionnaire, houseIds: instance.houses.map((house) => house.id) });
  // O totem da própria pessoa (#303): lido pela função do banco e decifrado aqui, no servidor. Se falhar, a página abre sem a medalha.
  const totemCode = houseCard && houseCard.kind === "house" && houseClient
    ? await readMemberTotems(houseClient, [user.id], { crypto: deps.crypto, questionnaire: deps.questionnaire, onUnreadable: (count) => log.warn("member_totems_unreadable", { count }) })
        .then((codes) => codes.get(user.id) ?? null)
        .catch((error: unknown) => {
          // Só o motivo curto (`member_totems_failed:<código>`): nunca id, valor cifrado nem mensagem do banco.
          log.warn("member_totems_failed", { reason: error instanceof Error ? error.message.slice(0, 40) : "unknown" });
          return null;
        })
    : null;
  const action = buttonClass("secondary", "lg");
  // Saudação com o primeiro nome (#324); sem nome legível, o título genérico. A área de novidades (#307) vem aqui depois.
  const name = firstName(own.displayName);
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold sm:text-4xl" data-testid="home-greeting">
        {name ? text.greeting.replace("{name}", name) : text.signedInTitle}
      </h1>
      {saved && (
        <p role="status" className={noticeClass("success")}>
          {instance.profile.saved}
        </p>
      )}
      {needsFullNameNotice(own.displayName) && (
        <p role="status" className={noticeClass("info")}>
          {instance.profile.completeNameNotice}
        </p>
      )}
      {/* A atividade da Nacional ainda por entregar vem antes de tudo (#527). */}
      <NationalCard activities={myActivities && myActivities.filter(isNationalPending)} />
      <HomeTeams teams={teams} swapNote={swapNote} />
      <NewsSection entries={newsFeed} text={instance.news} />
      {/* No computador, a casa à esquerda e as ações à direita (#324); no celular, uma coluna. */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        {/* Sem casa lida nem redes, o cartão não abre vazio. */}
        {(houseCard || own.socialLinks.length > 0) && (
        <div className={cardClass()}>
          {/* A casa e o gráfico da pessoa, só os eixos da casa (#203). */}
          {houseCard && (
            <OwnHouse
              card={houseCard}
              houses={instance.houses}
              text={instance.houseSelection}
              totem={totemCode ? { code: totemCode, name: totemName(deps.questionnaire, totemCode) } : null}
            />
          )}
          {/* Os próprios links de rede (#17), sempre pela lista segura do módulo de perfis. */}
          {own.socialLinks.length > 0 && (
            <section aria-labelledby="minhas-redes" className="flex flex-col gap-3">
              <h2 id="minhas-redes" className="text-xl font-bold">
                {instance.profile.socialLinksTitle}
              </h2>
              <SocialLinkList links={own.socialLinks} label={instance.profile.socialLinksTitle} />
            </section>
          )}
        </div>
        )}
        <div className={cardClass()}>
          {/* Medalhas do perfil público (#305): quais aparecem e em que ordem. */}
          <Link href="/medalhas" className={action}>
            {instance.publicProfile.prefs.homeLink}
          </Link>
          {/* Participação anterior no programa (#397): opcional, a coordenação nacional confirma. */}
          <Link href="/participacao" className={action}>
            {instance.academy.homeLink}
          </Link>
        </div>
      </div>
    </PageShell>
  );
}
