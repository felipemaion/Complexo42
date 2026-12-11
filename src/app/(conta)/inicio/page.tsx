import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { instance } from "@config/instance";
import { COORDINATION_PATH, readCoordinationMenu } from "@/modules/access";
import { coordinationViewDeps, NewsSection, OwnHouse, readMemberTotems, readNewsFeed, readOwnHouseCard, sessionHouseClient } from "@/modules/houses";
import { totemName } from "@/modules/questionnaire";
import { log } from "@/server/log";
import { firstName, loadOwnProfile, needsFullNameNotice, SocialLinkList } from "@/modules/profiles";
import { PROFILE_PATH, TASKS_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, noticeClass, PageShell } from "@/modules/ui";

export const metadata: Metadata = { title: instance.auth.signedInTitle };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

// Página inicial de quem entrou (#9): o dia a dia. A configuração da conta fica na aba Conta (#540). Sem perfil
// ainda, vai direto para o formulário (#12). O e-mail aparece só mascarado (cabeçalho e aqui), nunca inteiro.
export default async function SignedInHome({ searchParams }: Props) {
  // A página também confere (o layout e a página renderizam em paralelo); `cache` evita repetir.
  const { user, client } = await requireUserClient();
  const own = await loadOwnProfile(client, user.id);
  if (!own) redirect(PROFILE_PATH);
  const [params, coordination] = await Promise.all([searchParams, readCoordinationMenu(client, user.id)]);
  const saved = params.salvo === "1";
  const text = instance.auth;
  const deps = coordinationViewDeps();
  const houseClient = await sessionHouseClient();
  // Novidades (#307): as publicadas para o nível da pessoa e o cartão da janela de troca, quando aberta.
  const newsFeed = houseClient ? await readNewsFeed(houseClient) : [];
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
  const hasAcceptedHouse = houseCard?.kind === "house" && houseCard.isAccepted;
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
      <NewsSection entries={newsFeed} text={instance.news} />
      {/* No computador, a casa à esquerda e as ações à direita (#324); no celular, uma coluna. */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className={cardClass()}>
          <p className="text-lg text-ink-muted">
            {text.connectedAs} <strong className="text-ink">{user.maskedEmail}</strong>
          </p>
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
        <div className={cardClass()}>
          {/* Tarefas das equipes (#431). */}
          <Link href={TASKS_PATH} className={action}>
            {instance.teamWork.title}
          </Link>
          {/* Medalhas do perfil público (#305): quais aparecem e em que ordem. */}
          <Link href="/perfil/medalhas" className={action}>
            {instance.publicProfile.prefs.homeLink}
          </Link>
          {/* Participação anterior no programa (#397): opcional, a coordenação nacional confirma. */}
          <Link href="/perfil/participacao" className={action}>
            {instance.academy.homeLink}
          </Link>
          {/* Escolha da casa de formação (#76). */}
          <Link href="/casa" className={action}>
            {hasAcceptedHouse ? instance.houseSelection.ownHouseLink : instance.houseSelection.homeLink}
          </Link>
          {/* Coordenação (#26): só para quem tem papel de gestor. Conforto, não segurança (R15). */}
          {coordination.waitlist && (
            <Link href={COORDINATION_PATH} className={action}>
              {instance.coordination.homeLink}
            </Link>
          )}
        </div>
      </div>
    </PageShell>
  );
}
