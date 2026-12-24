import { ClearAnswersDraft } from "@/modules/houses/components/clear-answers-draft";
import type { Metadata } from "next";
import { instance } from "@config/instance";
import { toPublicQuestionnaire, totemName } from "@/modules/questionnaire";
import Link from "next/link";
import { coordinationViewDeps, getQuestionnaire, HouseFlow, HousePresentation, OwnHouse, readAcceptedHouse, readChangeHouse, readEndedHouse, readMemberTotems, readMySeries, readMySeriesTrail, readOwnHouseCard, readTransferWindow, sessionHouseClient } from "@/modules/houses";
import { requireUserBeforeHouse } from "@/server/auth/session";
import { log } from "@/server/log";
import { buttonClass, cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { readHouseCourses } from "@/modules/activities";
import { CoursesShortcut, HouseCourses } from "./courses";
import { SeriesTrailSection } from "./series-trail";

export const metadata: Metadata = { title: instance.houseSelection.title };

// Escolha da casa (#76, ADR 0008 §2). Quem já aceitou vê a sua casa; quem não, o fluxo. O
// questionário é lido no servidor (QUESTIONNAIRE_PATH ou o exemplo) e vai para a tela só com as
// perguntas; a pontuação e a chave ficam no servidor (ADR 0014 §1).
export default async function HousePage({ searchParams }: Readonly<{ searchParams: Promise<{ trocar?: string; curso_ok?: string; curso_erro?: string; trilha_ok?: string; trilha_etapa?: string }> }>) {
  const user = await requireUserBeforeHouse();
  const text = instance.houseSelection;
  const houseIds = instance.houses.map((h) => h.id);
  const client = await sessionHouseClient();
  const accepted = client ? await readAcceptedHouse(client, user.id, houseIds) : null;
  const house = instance.houses.find((h) => h.id === accepted);
  // Janela de transferência (ADR 0016): o banco decide; aqui só o link de troca, com a janela aberta pela coordenação nacional.
  const windowOpen = client && house ? await readTransferWindow(client) : false;
  const params = await searchParams;
  const changing = house !== undefined && params.trocar === "1" && windowOpen;
  // Troca de casa com a janela aberta (#268): a mesma comparação do "Escolher outra casa", montada no servidor a partir do que a
  // pessoa tem guardado (resultado e respostas cifradas); o navegador só recebe o perfil, a sugerida e um token selado.
  const change = changing && client && house ? { currentId: house.id, ...(await readChangeHouse(client, user.id)) } : undefined;
  // Sem casa porque a coordenação encerrou o vínculo (#702): avisa qual, e que a volta para ela é com a coordenação.
  const endedId = !house && client ? await readEndedHouse(client, user.id) : null;
  const ended = instance.houses.find((h) => h.id === endedId);

  // A medalha do totem (#303) e o gráfico da própria pessoa (#203): lidos e decifrados no servidor, só quando a casa é mostrada.
  const shown = client && house && !changing ? client : null;
  const deps = coordinationViewDeps();
  const card = shown && (await readOwnHouseCard(shown, user.id, { crypto: deps.crypto, questionnaire: deps.questionnaire, houseIds }));
  // Os cursos da casa (#740): lidos uma vez, para o atalho no alto e para a seção.
  const courses = shown ? await readHouseCourses(shown) : null;
  // A série (#605): só nas casas que têm séries; o banco devolve nada nas outras.
  const level = shown ? await readMySeries(shown) : null;
  const series = instance.series.levels.find((l) => l.key === level);
  // A trilha da primeira série (#762): o banco devolve nada fora dela.
  const trail = shown && level === instance.series.levels[0]?.key ? await readMySeriesTrail(shown, user.id) : null;
  // Se a leitura do totem falhar, a página abre sem a medalha. Só o motivo curto no log: nunca id, valor cifrado nem mensagem do banco.
  const totemCode = shown
    ? await readMemberTotems(shown, [user.id], { crypto: deps.crypto, questionnaire: deps.questionnaire, onUnreadable: (count) => log.warn("member_totems_unreadable", { count }) })
        .then((codes) => codes.get(user.id) ?? null)
        .catch((error: unknown) => {
          log.warn("member_totems_failed", { reason: error instanceof Error ? error.message.slice(0, 40) : "unknown" });
          return null;
        })
    : null;

  const questionnaire = toPublicQuestionnaire(getQuestionnaire());
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      {/* No celular os cursos ficam depois do cartão da casa: o atalho leva direto a eles (#740). */}
      {courses && <CoursesShortcut courses={courses} />}
      {ended && (
        <p role="status" className={noticeClass("info")} data-testid="house-ended-notice">
          {text.coordinationEndedNotice.replaceAll("{house}", ended.name)}
        </p>
      )}
      {/* Casa já definida (aceita em outra aba ou pela coordenação): a aba não fica com respostas (#797). */}
      {house && <ClearAnswersDraft />}
      {/* A trilha vem antes da casa: é o que quem está na primeira série tem a fazer (#762). */}
      {trail && <SeriesTrailSection data={trail} ok={params.trilha_ok} step={params.trilha_etapa} />}
      {house && !changing ? (
        <div className={cardClass()}>
          <HousePresentation
            house={house}
            title={text.acceptedTitle}
            firstStepsTitle={text.firstStepsTitle}
            videosTitle={text.videosTitle}
          />
          {series && (
            <p className="text-lg font-semibold" data-testid="my-series">
              {instance.series.text.mine.replace("{series}", series.name)}
            </p>
          )}
          {card && (
            <OwnHouse
              variant="profile"
              card={card}
              houses={instance.houses}
              text={text}
              totem={totemCode ? { code: totemCode, name: totemName(deps.questionnaire, totemCode) } : null}
            />
          )}
          {/* Casa definida: o próximo passo é o perfil (a página inicial leva a ele), ADR 0017. */}
          <div className="flex flex-col items-center gap-3 border-t border-line pt-5 sm:flex-row sm:justify-between">
            {windowOpen ? (
              <Link href="/casa?trocar=1" className={textLinkClass()} data-testid="change-house-link">
                {text.changeHouseLink}
              </Link>
            ) : (
              <p className="text-center text-base text-ink-muted sm:text-left" data-testid="transfer-closed-notice">
                {text.transferClosedNotice}
              </p>
            )}
            <Link href="/inicio" className={`${buttonClass("primary", "lg")} sm:w-auto sm:min-w-64`} data-testid="continue-link">
              {text.continueLink}
            </Link>
          </div>
        </div>
      ) : (
        <HouseFlow
          key={`${user.id}:${questionnaire.consentTermVersion}`}
          owner={user.id}
          houses={instance.houses}
          questionnaire={questionnaire}
          text={text}
          {...(change && { change })}
        />
      )}
      {/* Cursos da casa (#740): só com a casa mostrada (não durante a troca). */}
      {shown && <HouseCourses client={shown} courses={courses} ok={params.curso_ok} error={params.curso_erro} />}
    </PageShell>
  );
}
