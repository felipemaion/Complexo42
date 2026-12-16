// Por que o banco recusou (#684). As exceções têm texto fixo nas migrações; a tela recebe só um código desta lista
// fechada, nunca o texto do banco (R11).
export const workErrors = ["invalid", "assignee", "openTasks", "missionClosed", "text", "due", "stale", "team", "proposalLimit", "forbidden", "failed"] as const;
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
]);

export function refusalFor(code: unknown, message: unknown): WorkError {
  if (code === "42501") return "forbidden";
  if (code !== "22023") return "failed";
  return (typeof message === "string" && refusalMessages.get(message)) || "invalid";
}
