import { describe, expect, it } from "vitest";
import { teamActions } from "./my-tasks";
import { formToReopen, parseWorkForm } from "./work-forms";

const id = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const form = (entries: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
};

describe("parseWorkForm", () => {
  it("criar missão: apara o título e descrição vazia vira nula", () => {
    expect(parseWorkForm(form({ acao: "create_mission", equipe: id, titulo: "  Mutirão ", descricao: " ", pessoa: other, prazo: "2026-12-10" }))).toEqual({
      rpc: "create_team_mission", args: { p_team: id, p_title: "Mutirão", p_description: null, p_owner: other, p_due: "2026-12-10" },
    });
  });
  it("editar missão sem escolher responsável mantém o atual (nulo)", () => {
    expect(parseWorkForm(form({ acao: "update_mission", alvo: id, titulo: "Novo", pessoa: "", prazo: "2026-12-10" }))?.args).toMatchObject({ p_owner: null });
  });
  it("recusar só com motivo da lista", () => {
    expect(parseWorkForm(form({ acao: "refuse", alvo: id, motivo: "no_time" }))).toEqual({ rpc: "refuse_team_task", args: { p_task: id, p_reason: "no_time" } });
    expect(parseWorkForm(form({ acao: "refuse", alvo: id, motivo: "preguiça" }))).toBeNull();
  });
  it("criar tarefa: \"Requer aprovação da entrega\" vem da caixa marcada (P1)", () => {
    const fields = { acao: "create_task", alvo: id, titulo: "Divulgar", pessoa: other, prazo: "2026-12-10" };
    expect(parseWorkForm(form({ ...fields, aprovacao: "on" }))?.args).toMatchObject({ p_requires_approval: true });
    expect(parseWorkForm(form(fields))?.args).toMatchObject({ p_requires_approval: false });
    expect(parseWorkForm(form({ ...fields, aprovacao: "talvez" }))).toBeNull();
  });
  it("criar tarefa: os pontos vão como número; sem o campo, o banco usa 0", () => {
    const fields = { acao: "create_task", alvo: id, titulo: "Divulgar", pessoa: other, prazo: "2026-12-10" };
    expect(parseWorkForm(form({ ...fields, pontos: "20" }))?.args).toMatchObject({ p_points: 20 });
    expect(parseWorkForm(form({ ...fields, pontos: "0" }))?.args).toMatchObject({ p_points: 0 });
    expect(parseWorkForm(form(fields))?.args).not.toHaveProperty("p_points");
    expect(parseWorkForm(form({ ...fields, pontos: "-5" }))).toBeNull();
    expect(parseWorkForm(form({ ...fields, pontos: "" }))).toBeNull();
  });
  it("ligar, desligar e mudar a marca (ADR 0024)", () => {
    expect(parseWorkForm(form({ acao: "link", alvo: id, anterior: other }))).toEqual({ rpc: "add_team_task_dependency", args: { p_task: id, p_depends_on: other } });
    expect(parseWorkForm(form({ acao: "unlink", alvo: id, anterior: other }))).toEqual({ rpc: "remove_team_task_dependency", args: { p_task: id, p_depends_on: other } });
    expect(parseWorkForm(form({ acao: "approval", alvo: id, valor: "1" }))).toEqual({ rpc: "set_team_task_requires_approval", args: { p_task: id, p_requires: true } });
    expect(parseWorkForm(form({ acao: "approval", alvo: id, valor: "0" }))?.args).toMatchObject({ p_requires: false });
    expect(parseWorkForm(form({ acao: "link", alvo: id, anterior: "x" }))).toBeNull();
  });
  it("\"Começa em\" (P3): data ou vazio, que limpa o início", () => {
    expect(parseWorkForm(form({ acao: "inicio", alvo: id, inicio: "2026-12-20" }))).toEqual({ rpc: "set_team_task_start", args: { p_task: id, p_start: "2026-12-20" } });
    expect(parseWorkForm(form({ acao: "inicio", alvo: id, inicio: "" }))).toEqual({ rpc: "set_team_task_start", args: { p_task: id, p_start: null } });
    expect(parseWorkForm(form({ acao: "inicio", alvo: id, inicio: "20/12/2026" }))).toBeNull();
  });
  it("subitens (ADR 0025): acrescentar com título limpo, tirar e marcar", () => {
    expect(parseWorkForm(form({ acao: "item_add", alvo: id, subitem: "  Instagram " }))).toEqual({ rpc: "add_team_task_item", args: { p_task: id, p_title: "Instagram" } });
    expect(parseWorkForm(form({ acao: "item_add", alvo: id, subitem: "   " }))).toBeNull();
    expect(parseWorkForm(form({ acao: "item_add", alvo: id, subitem: "x".repeat(121) }))).toBeNull();
    expect(parseWorkForm(form({ acao: "item_remove", alvo: id }))).toEqual({ rpc: "remove_team_task_item", args: { p_item: id } });
    expect(parseWorkForm(form({ acao: "item_done", alvo: id, valor: "1" }))).toEqual({ rpc: "set_team_task_item_done", args: { p_item: id, p_done: true } });
    expect(parseWorkForm(form({ acao: "item_done", alvo: id, valor: "0" }))?.args).toMatchObject({ p_done: false });
    expect(parseWorkForm(form({ acao: "item_done", alvo: "x", valor: "1" }))).toBeNull();
  });
  it("recusa id, data, título e ação inválidos", () => {
    expect(parseWorkForm(form({ acao: "start", alvo: "x" }))).toBeNull();
    expect(parseWorkForm(form({ acao: "due", alvo: id, prazo: "10/12/2026" }))).toBeNull();
    expect(parseWorkForm(form({ acao: "due", alvo: id, prazo: "2026-02-31" }))).toBeNull();
    expect(parseWorkForm(form({ acao: "create_task", alvo: id, titulo: "ab", pessoa: other, prazo: "2026-12-10" }))).toBeNull();
    expect(parseWorkForm(form({ acao: "drop_table", alvo: id }))).toBeNull();
  });
});

describe("teamActions (só conforto: o banco decide)", () => {
  const task = { id: "t", status: "todo" as const, assigneeId: "outra", assignedBy: "lider", createdBy: "lider", dueOn: "2026-12-10" };
  it("quem conduz: reatribui, muda prazo e cancela", () => expect(teamActions(task, "lider", true)).toEqual(["reassign", "due", "cancel"]));
  it("entregue por outra pessoa: aprova ou devolve", () => expect(teamActions({ ...task, status: "delivered" }, "lider", true)).toEqual(["approve", "return", "due", "cancel"]));
  it("ninguém aprova a própria", () => expect(teamActions({ ...task, status: "delivered", assigneeId: "lider" }, "lider", true)).toEqual(["due", "cancel"]));
  it("membro: só na tarefa que criou para si", () => {
    expect(teamActions({ ...task, assigneeId: "eu", createdBy: "eu" }, "eu", false)).toEqual(["due", "cancel"]);
    expect(teamActions({ ...task, assigneeId: "eu" }, "eu", false)).toEqual([]);
  });
  it("aprovada ou cancelada não muda", () => {
    expect(teamActions({ ...task, status: "approved" }, "lider", true)).toEqual([]);
    expect(teamActions({ ...task, status: "cancelled" }, "lider", true)).toEqual([]);
  });
});

describe("proposta de tarefa (#704, ADR 0021 §4)", () => {
  it("propor: missão, título e descrição; sem responsável nem prazo", () => {
    expect(parseWorkForm(form({ acao: "propose", alvo: id, titulo: " Mapear escolas ", descricao: "" }))).toEqual({
      rpc: "propose_team_task", args: { p_mission: id, p_title: "Mapear escolas", p_description: null },
    });
  });
  it("aceitar pede responsável e prazo; recusar só a proposta", () => {
    expect(parseWorkForm(form({ acao: "accept_proposal", alvo: id, pessoa: other, prazo: "2027-01-10" }))).toEqual({
      rpc: "accept_team_task_proposal", args: { p_task: id, p_assignee: other, p_due: "2027-01-10" },
    });
    expect(parseWorkForm(form({ acao: "accept_proposal", alvo: id, pessoa: other }))).toBeNull();
    expect(parseWorkForm(form({ acao: "reject_proposal", alvo: id }))).toEqual({ rpc: "reject_team_task_proposal", args: { p_task: id } });
  });
});

describe("formToReopen (#666): que formulário a tela reabre depois do envio", () => {
  it("missão criada: a primeira tarefa da missão nova", () => expect(formToReopen("create_mission", "", { ok: true, id })).toBe(id));
  it("missão criada sem id do banco: nada", () => {
    expect(formToReopen("create_mission", "", { ok: true })).toBeNull();
    expect(formToReopen("create_mission", "", { ok: true, id: "x?erro=1" })).toBeNull();
  });
  it("erro ao criar missão: o próprio formulário de missão", () => expect(formToReopen("create_mission", "", { ok: false })).toBe("missao"));
  it("erro ao criar tarefa: o da mesma missão, só com id válido", () => {
    expect(formToReopen("create_task", other, { ok: false })).toBe(other);
    expect(formToReopen("create_task", "../fora", { ok: false })).toBeNull();
  });
  it("tarefa criada e outras ações: nada", () => {
    expect(formToReopen("create_task", other, { ok: true })).toBeNull();
    expect(formToReopen("approve", other, { ok: false })).toBeNull();
  });
});
