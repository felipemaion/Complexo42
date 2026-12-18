import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { refusalFor, refusalMessages, workErrors } from "./refusal";

describe("refusalFor (#684): o motivo da recusa vira um código fechado", () => {
  it.each([
    ["responsável inválido", "assignee"],
    ["a tarefa é de quem está na equipe", "assignee"],
    ["a missão ainda tem tarefas em aberto", "openTasks"],
    ["a missão está fechada", "missionClosed"],
    ["título ou descrição inválidos", "text"],
    ["prazo inválido", "due"],
    ["a tarefa não está entregue", "stale"],
    ["equipe inválida", "team"],
    ["não há proposta a aceitar", "stale"],
    ["não há proposta a recusar", "stale"],
    ["limite de propostas abertas", "proposalLimit"],
    ["a ligação criaria um ciclo", "cycle"],
    ["as tarefas já estão ligadas", "stale"],
    ["no máximo 10 anteriores por tarefa", "dependency"],
    ["só tarefa em A fazer ganha anterior", "dependency"],
    ["a marca só muda antes da entrega", "stale"],
    ["o prazo não pode vir antes do início", "beforeStart"],
    ["o início não passa do prazo", "beforeStart"],
    ["o subitem precisa de 1 a 120 letras", "itemText"],
    ["no máximo 20 subitens por tarefa", "itemLimit"],
    ["a tarefa está fechada", "stale"],
    ["dias do modelo inválidos", "templateDays"],
    ["no máximo 50 tarefas por modelo", "templateLimit"],
    ["esfera fora do alcance da âncora", "sphere"],
    ["o modelo está arquivado", "stale"],
    ["a missão precisa de começo e prazo", "beforeStart"],
    ["tarefas do modelo inválidas", "invalid"],
  ])("22023 %s → %s", (message, reason) => expect(refusalFor("22023", message)).toBe(reason));

  it("sem permissão, motivo desconhecido e falha qualquer", () => {
    expect(refusalFor("42501", "só o responsável entrega")).toBe("forbidden");
    expect(refusalFor("22023", "outra coisa")).toBe("invalid");
    expect(refusalFor("23505", "duplicate key value")).toBe("failed");
    expect(refusalFor(undefined, undefined)).toBe("failed");
  });

  it("iniciar recusado porque espera outra tarefa: o título que vem na mensagem não sobe (P2)", () => {
    expect(refusalFor("22023", "a tarefa espera: Escolher o local, Preparar o material")).toBe("waiting");
  });

  it("nunca devolve o texto do banco", () => expect(workErrors).toContain(refusalFor("22023", "a missão secreta X")));

  // Se uma migração mudar o texto da exceção, o aviso cairia no genérico sem ninguém ver. Vale a última definição de cada
  // função: a mensagem que só existia numa versão antiga não conta.
  it("todo motivo mapeado existe na definição atual de alguma função", () => {
    const latest = new Map<string, string>();
    for (const file of readdirSync("supabase/migrations").sort()) {
      const sql = readFileSync(`supabase/migrations/${file}`, "utf8");
      for (const [body, name] of sql.matchAll(/create (?:or replace )?function ((?:public|app)\.\w+)\([\s\S]*?\n\$\$;/g)) latest.set(name!, body);
    }
    const current = [...latest.values()].join("\n");
    for (const message of refusalMessages.keys()) expect(current, message).toContain(`'${message}'`);
  });
});
