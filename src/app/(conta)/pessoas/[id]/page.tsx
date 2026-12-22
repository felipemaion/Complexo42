import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { readProfileBadges } from "@/modules/badges";
import { MedalCard } from "@/modules/badges/components/medal-card";
import { sessionHouseClient } from "@/modules/houses";
import { ContactButtons, ContactRequestCard, parseRequestSentOutcome, photoUrl, readContactAccess, readContactRequestState, requestCardView } from "@/modules/profiles";
import { readPointsAccess } from "@/modules/points";
import { listPortfolio, type PortfolioClient } from "@/modules/portfolio";
import { PortfolioList } from "@/modules/portfolio/components/portfolio-list";
import { readPublicProfile } from "@/modules/public-profile";
import { readPersonSkills, SkillChips } from "@/modules/skills";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import Link from "next/link";
import { buttonClass, cardClass, noticeClass, PageShell } from "@/modules/ui";
import { requestContactAction, viewContactAction } from "./actions";
import { resolveBadges } from "./badge-views";
import { GrantBadge } from "./grant-badge";

export const metadata: Metadata = { title: instance.publicProfile.title, robots: { index: false, follow: false } };

// Perfil público (#305): foto, nome e as medalhas que o dono deixou visíveis, na ordem dele. Só para membro ativo; o banco
// (`public_profile`) devolve o mesmo vazio para "não existe", "inativo" e "sem permissão", e a página responde o mesmo 404.
// Contato, formação, atividade e respostas nunca passam por aqui.
export default async function PublicProfilePage({ params, searchParams }: Readonly<{ params: Promise<{ id: string }>; searchParams: Promise<{ medalha?: string; contato?: string }> }>) {
  const { id } = await params;
  const { medalha, contato } = await searchParams;
  const { user, client: authClient } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const withPhoto = instance.profile.photoEnabled;
  const person = await readPublicProfile(client, id, decryptField, { withPhoto });
  if (!person) notFound();
  const text = instance.publicProfile;
  // Habilidades (#406): só o que a RLS de `profile_skills` libera (a própria pessoa e a coordenação do escopo).
  // Para os demais volta vazio, e a seção nem aparece: não dá para distinguir "sem habilidade" de "sem permissão".
  // Pontos (#32): o link só para quem alcança algum lançamento da pessoa; os números ficam na página própria.
  const [shown, skills, medals, points] = await Promise.all([resolveBadges(client, person.id, person.badges), readPersonSkills(client, person.id), readProfileBadges(client, person.id), person.id === user.id ? "none" : readPointsAccess(client, person.id)]);
  // Portfólio (#70): a mesma regra das habilidades. Quem a RLS não deixa ver recebe vazio, e a seção nem aparece.
  const portfolio = await listPortfolio(authClient as unknown as PortfolioClient, person.id);
  // Só mostra "ver contato" de OUTRA pessoa e só dos contatos que a regra libera (sem auditar nem ler o valor).
  const access = person.id === user.id ? null : await readContactAccess(authClient, person.id);
  // Pedido de contato (#534): só entre colegas de equipe; o banco diz o estado (recusado aparece como pendente).
  const requestState = person.id === user.id ? null : await readContactRequestState(authClient, person.id);
  const requestView = requestState ? requestCardView(requestState) : null;
  return (
    <PageShell width="form">
      <section className={cardClass()} aria-labelledby="perfil-publico-nome">
        {person.hasPhoto && (
          // Rota protegida por sessão: o otimizador do Next não teria o cookie, então <img> comum.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photoUrl(person.id)} alt={text.photoAlt} width={96} height={128} className="h-32 w-24 rounded-control border border-line object-cover" />
        )}
        <h1 id="perfil-publico-nome" className="text-3xl font-bold sm:text-4xl">
          {person.name ?? text.unreadableName}
        </h1>
        {instance.messages.enabled && person.id !== user.id && (
          <Link href={`/mensagens/nova?para=${person.id}`} className={`${buttonClass("secondary")} self-start`}>
            {instance.messages.sendFromProfile}
          </Link>
        )}
        {(points === "full" || points === "partial") && (
          <Link href={`/pessoas/${person.id}/pontos`} className={`${buttonClass("secondary")} self-start`}>
            {instance.points.personLink}
          </Link>
        )}
      </section>
      <section className={cardClass()} aria-labelledby="perfil-publico-medalhas">
        <h2 id="perfil-publico-medalhas" className="text-2xl font-semibold">
          {text.badgesTitle}
        </h2>
        {medals === null && (
          <p role="alert" className={noticeClass("error")}>
            {text.medals.failed}
          </p>
        )}
        {shown.length === 0 && medals?.length === 0 && <p className="text-lg text-ink-muted">{text.noBadges}</p>}
        {shown.length > 0 && (
          <ul className="flex flex-wrap gap-4" data-testid="public-badges">
            {shown.map((v) => (
              <li key={v.kind} data-badge-kind={v.kind}>
                {v.node}
              </li>
            ))}
          </ul>
        )}
        {/* Medalhas recebidas (#37): a justificativa é pública entre os membros; revogada e oculta o banco não devolve. */}
        {medals && medals.length > 0 && (
          <ul className="grid gap-3 sm:grid-cols-2" data-testid="public-medals">
            {medals.map((medal) => (
              <li key={medal.awardId} className="min-w-0" data-award-id={medal.awardId}>
                <MedalCard medal={medal} />
              </li>
            ))}
          </ul>
        )}
      </section>
      {skills.length > 0 && (
        <section className={cardClass()} aria-labelledby="perfil-publico-habilidades">
          <h2 id="perfil-publico-habilidades" className="text-2xl font-semibold">
            {instance.skills.viewTitle}
          </h2>
          <SkillChips skills={skills} />
        </section>
      )}
      {portfolio && portfolio.length > 0 && (
        <section className={cardClass()} aria-labelledby="perfil-publico-portfolio">
          <h2 id="perfil-publico-portfolio" className="text-2xl font-semibold">
            {instance.portfolio.viewTitle}
          </h2>
          <PortfolioList items={portfolio} text={instance.portfolio} />
        </section>
      )}
      <GrantBadge client={client} userId={user.id} profileId={person.id} outcome={medalha} />
      {requestView && (
        <div className={cardClass()}>
          <ContactRequestCard
            view={requestView}
            targetId={person.id}
            outcome={parseRequestSentOutcome(contato)}
            action={requestContactAction}
            text={instance.contactRequest}
          />
        </div>
      )}
      {access && (access.whatsapp || access.social || access.email) && (
        <div className={cardClass()}>
          <ContactButtons targetId={person.id} access={access} action={viewContactAction} text={instance.contactView} />
        </div>
      )}
    </PageShell>
  );
}
