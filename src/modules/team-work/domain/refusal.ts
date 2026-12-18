// Por que o banco recusou (#684). As exceções têm texto fixo nas migrações; a tela recebe só um código desta lista
// fechada, nunca o texto do banco (R11).
export const workErrors = ["invalid", "assignee", "openTasks", "missionClosed", "text", "due", "stale", "team", "proposalLimit", "cycle", "dependency", "waiting", "beforeStart", "itemText", "itemLimit", "templateDays", "templateLimit", "sphere", "forbidden", "failed"] as const;
export type WorkError = (typeof workErrors)[number];

export const refusalMessages: ReadonlyMap<string, WorkError> = new Map<string, WorkError>([
  ["responsável inválido", "assignee"],
  ["a tarefa é de quem está na equipe", "assignee"],
  ["a missão ainda tem tarefas em aberto", "openTasks"],
  ["a missão está fechada", "missionClosed"],
  ["título ou descrição inválidos", "text"],
  ["a missão precisa de prazo", "due"],
  ["a tarefa precisa de prazo", "due"],
  ["prazo inválido", "due"],
  ["a tarefa não está entregue", "stale"],
  ["a tarefa não está em Fazendo", "stale"],
  ["a tarefa não está em A fazer", "stale"],
  ["a tarefa não pode mais ser cancelada", "stale"],
  ["não há o que reatribuir", "stale"],
  ["equipe inválida", "team"],
  ["não há proposta a aceitar", "stale"],
  ["não há proposta a recusar", "stale"],
  ["limite de propostas abertas", "proposalLimit"],
  // Dependências (ADR 0024).
  ["a ligação criaria um ciclo", "cycle"],
  ["as tarefas já estão ligadas", "stale"],
  ["as tarefas não estão ligadas", "stale"],
  ["no máximo 10 anteriores por tarefa", "dependency"],
  ["só tarefa em A fazer ganha anterior", "dependency"],
  ["tarefa cancelada ou proposta não vira anterior", "dependency"],
  ["as duas tarefas precisam ser da mesma missão", "dependency"],
  ["uma tarefa não depende de si mesma", "dependency"],
  ["tarefa aprovada não perde anterior", "stale"],
  ["a marca só muda antes da entrega", "stale"],
  ["o prazo não pode vir antes do início", "beforeStart"],
  ["o início não passa do prazo", "beforeStart"],
  // Subitens (ADR 0025).
  ["o subitem precisa de 1 a 120 letras", "itemText"],
  ["no máximo 20 subitens por tarefa", "itemLimit"],
  ["a tarefa está fechada", "stale"],
  // Modelos de missão (ADR 0025).
  ["título ou descrição do modelo inválidos", "text"],
  ["dias do modelo inválidos", "templateDays"],
  ["no máximo 50 tarefas por modelo", "templateLimit"],
  ["esfera fora do alcance da âncora", "sphere"],
  ["o modelo está arquivado", "stale"],
  ["as duas tarefas precisam ser do mesmo modelo", "dependency"],
  // Nova missão a partir de modelo (fatia 12).
  ["a missão precisa de começo e prazo", "beforeStart"],
  ["tarefas do modelo inválidas", "invalid"],
]);

/** "a tarefa espera: <títulos>" (P2): o começo é fixo; os títulos são da pessoa e não sobem. */
const WAITING_PREFIX = "a tarefa espera: ";

export function refusalFor(code: unknown, message: unknown): WorkError {
  if (code === "42501") return "forbidden";
  if (code !== "22023") return "failed";
  if (typeof message !== "string") return "invalid";
  if (message.startsWith(WAITING_PREFIX)) return "waiting";
  return refusalMessages.get(message) ?? "invalid";
}
