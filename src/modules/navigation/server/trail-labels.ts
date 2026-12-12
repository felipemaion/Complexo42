// Nome de cada página da trilha do cabeçalho (#540): o mesmo título que a própria página usa, vindo de
// `config/` (R17). Fica no servidor para o componente do navegador receber só estes textos, não a config.
import { instance } from "@config/instance";

export const trailLabels: Readonly<Record<string, string>> = {
  "/casa": instance.houseSelection.title,
  "/tarefas": instance.teamWork.title,
  "/tarefas/troca-de-equipe": instance.teamSwap.title,
  "/mensagens": instance.messages.title,
  "/mensagens/nova": instance.messages.newTitle,
  "/medalhas": instance.publicProfile.prefs.title,
  "/participacao": instance.academy.title,
  "/conta": instance.account.title,
  "/conta/dados": instance.profile.title,
  "/conta/contato": instance.contactVisibility.title,
  "/conta/bloqueados": instance.messages.blockedTitle,
  "/conta/habilidades": instance.skills.title,
  "/conta/relatos": instance.problemReport.queue.title,
  "/conta/portfolio": instance.portfolio.title,
  "/conta/senha": instance.password.title,
  "/conta/termo": instance.account.termTitle,
  "/coordenacao": instance.coordination.title,
  "/coordenacao/atividades": instance.activities.title,
  "/coordenacao/autorizados": instance.coordination.allowlist.title,
  "/coordenacao/bloqueio": instance.coordination.memberBlock.title,
  "/coordenacao/espera": instance.coordination.waitlist.title,
  "/coordenacao/equipes": instance.teams.title,
  "/coordenacao/habilidades": instance.skills.queue.title,
  "/coordenacao/medalhas": instance.badgesAdmin.title,
  "/coordenacao/pessoas": instance.skills.search.title,
  "/coordenacao/casas/analise": instance.questionnaireCoordination.queue.title,
  "/coordenacao/casas/delegacoes": instance.questionnaireCoordination.delegations.title,
  "/coordenacao/casas/resultados": instance.questionnaireCoordination.results.title,
};
