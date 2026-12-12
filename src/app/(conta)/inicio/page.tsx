import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { instance } from "@config/instance";
import { isNationalPending, readMyActivities } from "@/modules/activities";
import { buildNewsFeed, coordinationViewDeps, OwnHouse, readMemberTotems, readNewsParts, readOwnHouseCard, sessionHouseClient } from "@/modules/houses";
import { totemName } from "@/modules/questionnaire";
import { readMyTasks, readMyTeams, teamDigest } from "@/modules/team-work";
import { log } from "@/server/log";
import { firstName, loadOwnProfile, needsFullNameNotice, SocialLinkList } from "@/modules/profiles";
import { PROFILE_PATH } from "@/server/auth/routes";
import { countUnreadMessages, type MessagesClient } from "@/modules/messages/server/messages";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, noticeClass, PageShell } from "@/modules/ui";
import { readMyTeamSwap } from "@/modules/teams";
import { ClearReadParam } from "./clear-read-param";
import { NewsArea } from "./news";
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
  const readResult = params.lida === "1" ? "ok" : params.lida === "erro" ? "error" : null;
  const text = instance.auth;
  const deps = coordinationViewDeps();
  const houseClient = await sessionHouseClient();
  // A área única de novidades (#307, ADR 0022): a atividade da Nacional por entregar (#527), a troca de equipe (#607:
  // a janela aberta ou o pedido aguardando), a troca de casa e as publicadas não lidas. Tudo lido em paralelo.
  const [newsParts, myTasks, myTeams, myActivities, mySwap] = houseClient
    ? await Promise.all([
        readNewsParts(houseClient),
        readMyTasks(houseClient, user.id, { openOnly: true }),
        readMyTeams(houseClient, user.id),
        readMyActivities(houseClient),
        readMyTeamSwap(houseClient),
      ])
    : [{ items: [], windowOpen: false }, null, null, null, null];
  const swap = mySwap?.ok ? mySwap.swap : null;
  const swapNote = swap?.request?.status === "pending" ? "pending" : swap?.windowOpen && swap.team ? "open" : null;
  const unreadMessages = instance.messages.enabled ? await countUnreadMessages(client as unknown as MessagesClient) : 0;
  const newsFeed = buildNewsFeed({ ...newsParts, unreadMessages, national: myActivities && myActivities.filter(isNationalPending), teamSwap: swapNote });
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
  // Saudação com o primeiro nome (#324); sem nome legível, o título genérico.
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
      {/* O resultado de "Marcar como lida" fica fora da área: marcar a última faz a área sumir. */}
      {readResult && (
        <p role={readResult === "ok" ? "status" : "alert"} className={noticeClass(readResult === "ok" ? "success" : "error")} data-testid="news-read-result">
          {readResult === "ok" ? instance.news.markedRead : instance.news.markReadFailed}
        </p>
      )}
      {readResult && <ClearReadParam />}
      {/* A área de novidades vem antes de tudo: a Nacional primeiro (#527), depois a troca de equipe e de casa e as publicadas. */}
      <NewsArea entries={newsFeed} />
      <HomeTeams teams={teams} />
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
