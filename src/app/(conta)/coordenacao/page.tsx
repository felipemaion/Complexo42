import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { instance } from "@config/instance";
import { ALLOWLIST_UPLOAD_PATH, MEMBER_BLOCK_PATH, ROLE_GRANTS_PATH, WAITLIST_QUEUE_PATH, readCoordinationMenu } from "@/modules/access";
import { readCoordinationLinks } from "@/modules/houses";
import { REGIONS_PATH } from "@/modules/regions";
import { HOME_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, PageShell, textLinkClass } from "@/modules/ui";

export const metadata: Metadata = { title: instance.coordination.title };

const big = buttonClass("secondary", "lg");

// Entrada da coordenação (#26). Os atalhos seguem os papéis de quem está logado, só por
// conforto: cada tela pede ao banco, com o JWT da pessoa, e o banco recusa quem não pode (R15).
export default async function CoordinationHome() {
  const { user, client } = await requireUserClient();
  const menu = await readCoordinationMenu(client, user.id);
  if (!menu.waitlist) redirect(HOME_PATH);
  const text = instance.coordination;
  // Atalhos do questionário só para quem pode: a nacional ou um delegado (o banco responde).
  const questionnaire = await readCoordinationLinks();
  const links = instance.questionnaireCoordination;
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {/* Atalhos em grade no computador (#324). */}
      <div className={`${cardClass()} sm:grid sm:grid-cols-2`}>
      <Link href={WAITLIST_QUEUE_PATH} className={big}>
        {text.waitlist.menuLink}
      </Link>
      <Link href={MEMBER_BLOCK_PATH} className={big}>
        {text.memberBlock.menuLink}
      </Link>
      {/* Papéis por escopo (#22): o banco decide quem pode dar e retirar; a tela é só atalho. */}
      <Link href={ROLE_GRANTS_PATH} className={big}>
        {text.roles.menuLink}
      </Link>
      {/* Regiões (#528): só gestor de estado ou da nacional; `create_region` recusa os outros. */}
      {menu.regions && (
        <Link href={REGIONS_PATH} className={big}>
          {instance.coordination.regions.menuLink}
        </Link>
      )}
      {menu.allowlist && (
        <Link href={ALLOWLIST_UPLOAD_PATH} className={big}>
          {text.allowlist.menuLink}
        </Link>
      )}
      {/* Novidades da página inicial (#307): qualquer gestor, na própria unidade e nas de baixo. */}
      <Link href="/coordenacao/novidades" className={big}>
        {instance.news.admin.menuLink}
      </Link>
      {/* Busca de pessoas por habilidade (#23): o banco decide quem vê quem; a tela é só atalho. */}
      <Link href="/coordenacao/pessoas" className={big}>
        {instance.skills.search.menuLink}
      </Link>
      {/* Mapa dos membros (#24): só faixas por área, no escopo de quem vê; o banco decide. */}
      <Link href="/coordenacao/mapa" className={big}>
        {instance.memberMap.menuLink}
      </Link>
      {/* Equipes (#28, #29): quem é monitor ou gestor cria e forma equipes; o banco confere o escopo. */}
      <Link href="/coordenacao/equipes" className={big}>
        {instance.teams.menuLink}
      </Link>
      {/* Medalhas (#35): quem é monitor ou gestor cria e revoga; a concessão é no perfil da pessoa. */}
      <Link href="/coordenacao/medalhas" className={big}>
        {instance.badgesAdmin.menuLink}
      </Link>
      {(questionnaire.national || questionnaire.delegate) && (
        <>
          <Link href="/coordenacao/casas/resultados" className={big}>
            {links.linkResults}
          </Link>
          <Link href="/coordenacao/casas/analise" className={big}>
            {links.linkQueue}
          </Link>
        </>
      )}
      {questionnaire.national && (
        <>
          <Link href="/coordenacao/casas/delegacoes" className={big}>
            {links.linkDelegations}
          </Link>
          <Link href="/coordenacao/casas/janela" className={big}>
            {links.linkWindow}
          </Link>
          <Link href="/coordenacao/participacao" className={big}>
            {instance.academy.queue.menuLink}
          </Link>
          <Link href="/coordenacao/habilidades" className={big}>
            {instance.skills.queue.menuLink}
          </Link>
          <Link href="/coordenacao/habilidades/catalogo" className={big}>
            {instance.skills.catalog.menuLink}
          </Link>
        </>
      )}
      </div>
      <Link href={HOME_PATH} className={`${textLinkClass()} self-center`}>
        {text.homeBackLink}
      </Link>
    </PageShell>
  );
}
