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
  ])("22023 %s → %s", (message, reason) => expect(refusalFor("22023", message)).toBe(reason));

  it("sem permissão, motivo desconhecido e falha qualquer", () => {
    expect(refusalFor("42501", "só o responsável entrega")).toBe("forbidden");
    expect(refusalFor("22023", "outra coisa")).toBe("invalid");
    expect(refusalFor("23505", "duplicate key value")).toBe("failed");
    expect(refusalFor(undefined, undefined)).toBe("failed");
  });

  it("nunca devolve o texto do banco", () => expect(workErrors).toContain(refusalFor("22023", "a missão secreta X")));

  // Se uma migração mudar o texto da exceção, o aviso cairia no genérico sem ninguém ver.
  it("todo motivo mapeado existe nas migrações", () => {
    const sql = readdirSync("supabase/migrations").map((file) => readFileSync(`supabase/migrations/${file}`, "utf8")).join("\n");
    for (const message of Object.keys(refusalMessages)) expect(sql, message).toContain(`'${message}'`);
  });
});
