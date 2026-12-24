import { describe, expect, it } from "vitest";
import { canArchiveTemplate, fitTasks, holdsAnchor, missionDefaults, offeredSpheres, saveAnchors, parseTemplateForm, parseUseTemplateForm, splitTemplates, summarizeSpheres, taskDates, usableTeams, waitingOn, type TemplateAnchor, type TemplateSummary } from "./templates";

const form = (entries: [string, string][]) => {
  const data = new FormData();
  for (const [key, value] of entries) data.append(key, value);
  return data;
};
const T = "11111111-1111-4111-8111-111111111111";
const U = "22222222-2222-4222-8222-222222222222";

describe("offeredSpheres", () => {
  it("oferece só da âncora para baixo, como app.check_template_spheres", () => {
    expect(offeredSpheres("national", true)).toEqual(["national", "state", "regional", "monitor", "house", "team_lead", "team"]);
    expect(offeredSpheres("state", true)).toEqual(["state", "regional", "monitor", "house", "team_lead", "team"]);
    expect(offeredSpheres("region", true)).toEqual(["regional", "monitor", "house", "team_lead", "team"]);
    expect(offeredSpheres("team", true)).toEqual(["team_lead", "team"]);
  });
  it("ao líder, só quem conduz a equipe (T5)", () => {
    expect(offeredSpheres("team", false)).toEqual(["team"]);
  });
});

describe("parseTemplateForm", () => {
  it("cria o modelo como \"Só eu\"", () => {
    expect(parseTemplateForm(form([["acao", "tpl_create"], ["ancora", T], ["titulo", "  Mutirão  "], ["descricao", ""]]))).toEqual({
      rpc: "create_mission_template",
      args: { p_anchor: T, p_title: "Mutirão", p_description: null, p_spheres: [] },
    });
  });
  it("salva as esferas marcadas e recusa esfera desconhecida", () => {
    const base: [string, string][] = [["acao", "tpl_update"], ["alvo", T], ["titulo", "Mutirão"], ["descricao", "Texto"]];
    expect(parseTemplateForm(form([...base, ["esfera", "state"], ["esfera", "team"]]))?.args.p_spheres).toEqual(["state", "team"]);
    expect(parseTemplateForm(form(base))?.args.p_spheres).toEqual([]);
    expect(parseTemplateForm(form([...base, ["esfera", "todo_mundo"]]))).toBeNull();
  });
  it("tarefa do modelo: dia vazio é nulo, número de 0 a 365, início até o prazo", () => {
    const task = (start: string, due: string) => form([["acao", "tpl_task_add"], ["alvo", T], ["titulo", "Escolher o local"], ["inicio_dia", start], ["prazo_dia", due], ["aprovacao", "on"]]);
    expect(parseTemplateForm(task("", "7"))).toEqual({
      rpc: "add_mission_template_task",
      args: { p_template: T, p_title: "Escolher o local", p_description: null, p_requires_approval: true, p_start_offset: null, p_due_offset: 7 },
    });
    expect(parseTemplateForm(task("0", "0"))?.args).toMatchObject({ p_start_offset: 0, p_due_offset: 0 });
    expect(parseTemplateForm(task("9", "3"))).toBeNull();
    expect(parseTemplateForm(task("0", "400"))).toBeNull();
    expect(parseTemplateForm(task("-1", "3"))).toBeNull();
    expect(parseTemplateForm(task("1.5", "3"))).toBeNull();
  });
  it("ligações, subitens, tirar e arquivar", () => {
    expect(parseTemplateForm(form([["acao", "tpl_link"], ["alvo", T], ["anterior", U]]))).toEqual({ rpc: "add_mission_template_dependency", args: { p_task: T, p_depends_on: U } });
    expect(parseTemplateForm(form([["acao", "tpl_unlink"], ["alvo", T], ["anterior", U]]))?.rpc).toBe("remove_mission_template_dependency");
    expect(parseTemplateForm(form([["acao", "tpl_item_add"], ["alvo", T], ["subitem", " Cartaz "]]))).toEqual({ rpc: "add_mission_template_item", args: { p_task: T, p_title: "Cartaz" } });
    expect(parseTemplateForm(form([["acao", "tpl_item_add"], ["alvo", T], ["subitem", "  "]]))).toBeNull();
    expect(parseTemplateForm(form([["acao", "tpl_item_remove"], ["alvo", T]]))).toEqual({ rpc: "remove_mission_template_item", args: { p_item: T } });
    expect(parseTemplateForm(form([["acao", "tpl_task_remove"], ["alvo", T]]))).toEqual({ rpc: "remove_mission_template_task", args: { p_task: T } });
    expect(parseTemplateForm(form([["acao", "tpl_archive"], ["alvo", T]]))).toEqual({ rpc: "archive_mission_template", args: { p_template: T } });
  });
  it("recusa ação desconhecida e id inválido", () => {
    expect(parseTemplateForm(form([["acao", "create_mission"], ["alvo", T]]))).toBeNull();
    expect(parseTemplateForm(form([["acao", "tpl_archive"], ["alvo", "x"]]))).toBeNull();
  });
});

const summary = (over: Partial<TemplateSummary>): TemplateSummary => ({
  id: T, title: "Modelo", description: null, archived: false, mine: false, anchorName: "SP", spheres: ["team"], taskCount: 0, ...over,
});

describe("splitTemplates", () => {
  const list = [
    summary({ id: "a", title: "Doação de sangue", mine: false }),
    summary({ id: "b", title: "Mutirão", mine: true, archived: true }),
    summary({ id: "c", title: "Arrecadação", mine: true }),
    summary({ id: "d", title: "Velho", mine: false, archived: true }),
  ];
  it("meus (os arquivados por último) e disponíveis (só ativos de outros)", () => {
    const { mine, available } = splitTemplates(list, "");
    expect(mine.map((t) => t.id)).toEqual(["c", "b"]);
    expect(available.map((t) => t.id)).toEqual(["a"]);
  });
  it("a busca ignora acento e caixa", () => {
    expect(splitTemplates(list, "DOACAO").available.map((t) => t.id)).toEqual(["a"]);
    expect(splitTemplates(list, "doação").mine).toEqual([]);
  });
});

describe("holdsAnchor e canArchiveTemplate", () => {
  const anchors: TemplateAnchor[] = [
    { id: "sp", name: "SP", key: "state", path: "br.sp", coordinates: true, manager: true },
    { id: "eq9", name: "Equipe 9", key: "team", path: "br.mg.cen.eq9", coordinates: false, manager: false },
  ];
  it("coordenação vale na unidade e abaixo; o líder só na própria equipe", () => {
    expect(holdsAnchor({ id: "abc", path: "br.sp.abc" }, anchors)).toEqual({ holds: true, coordinates: true });
    expect(holdsAnchor({ id: "spx", path: "br.spx" }, anchors)).toEqual({ holds: false, coordinates: false });
    expect(holdsAnchor({ id: "eq9", path: "br.mg.cen.eq9" }, anchors)).toEqual({ holds: true, coordinates: false });
    expect(holdsAnchor({ id: "br", path: "br" }, anchors)).toEqual({ holds: false, coordinates: false });
  });
  it("arquiva o dono com poder ou um gestor acima do compartilhado; o \"Só eu\" de outro, ninguém", () => {
    expect(canArchiveTemplate({ mine: false, spheres: ["team"], anchor: { id: "abc", path: "br.sp.abc" } }, anchors)).toBe(true);
    expect(canArchiveTemplate({ mine: false, spheres: [], anchor: { id: "abc", path: "br.sp.abc" } }, anchors)).toBe(false);
    expect(canArchiveTemplate({ mine: true, spheres: [], anchor: { id: "eq9", path: "br.mg.cen.eq9" } }, anchors)).toBe(true);
    expect(canArchiveTemplate({ mine: false, spheres: ["team"], anchor: { id: "eq9", path: "br.mg.cen.eq9" } }, anchors)).toBe(false);
  });
});

describe("summarizeSpheres", () => {
  it("as duas primeiras de cima para baixo e quantas faltam", () => {
    expect(summarizeSpheres(["team", "state", "regional", "house", "monitor"])).toEqual({ shown: ["state", "regional"], more: 3 });
    expect(summarizeSpheres(["team"])).toEqual({ shown: ["team"], more: 0 });
    expect(summarizeSpheres([])).toEqual({ shown: [], more: 0 });
  });
});

// Fatia 12: nova missão a partir de um modelo.
const M = "33333333-3333-4333-8333-333333333333";
const P = "44444444-4444-4444-8444-444444444444";
const A = "55555555-5555-4555-8555-555555555555";
const B = "66666666-6666-4666-8666-666666666666";
const useBase: [string, string][] = [["modelo", M], ["equipe", T], ["titulo", "Mutirão do bairro"], ["descricao", ""], ["pessoa", P], ["inicio", "2027-03-01"], ["prazo", "2027-03-20"]];

describe("parseUseTemplateForm", () => {
  it("vira create_team_mission_from_template com a escolha de cada tarefa", () => {
    const call = parseUseTemplateForm(form([...useBase, ["tarefa", A], [`responsavel:${A}`, U], [`inicio:${A}`, "2027-03-02"], [`prazo:${A}`, "2027-03-05"], ["tarefa", B], [`responsavel:${B}`, ""], [`inicio:${B}`, ""], [`prazo:${B}`, "2027-03-20"]]));
    expect(call).toEqual({
      rpc: "create_team_mission_from_template",
      args: {
        p_template: M, p_team: T, p_title: "Mutirão do bairro", p_description: null, p_owner: P, p_start: "2027-03-01", p_due: "2027-03-20",
        p_tasks: [{ task: A, assignee: U, start: "2027-03-02", due: "2027-03-05" }, { task: B, assignee: null, start: null, due: "2027-03-20" }],
      },
    });
  });

  it("sem tarefas escolhidas, manda a lista vazia e o banco calcula pelo dia +N", () => {
    expect(parseUseTemplateForm(form(useBase))?.args.p_tasks).toEqual([]);
  });

  it("o prazo à mão pode passar o da missão, como no create_team_task: só avisa depois", () => {
    expect(parseUseTemplateForm(form([...useBase, ["tarefa", A], [`prazo:${A}`, "2027-04-30"]]))?.args.p_tasks).toEqual([{ task: A, assignee: null, start: null, due: "2027-04-30" }]);
  });

  it("recusa a forma errada: missão sem começo, começo depois do prazo, tarefa com início depois do prazo, uuid ou data inválidos", () => {
    expect(parseUseTemplateForm(form(useBase.filter(([key]) => key !== "inicio")))).toBeNull();
    expect(parseUseTemplateForm(form(useBase.map(([key, value]) => [key, key === "inicio" ? "2027-03-21" : value] as [string, string])))).toBeNull();
    expect(parseUseTemplateForm(form([...useBase, ["tarefa", A], [`inicio:${A}`, "2027-03-06"], [`prazo:${A}`, "2027-03-05"]]))).toBeNull();
    expect(parseUseTemplateForm(form([...useBase, ["tarefa", "x"]]))).toBeNull();
    expect(parseUseTemplateForm(form([...useBase, ["tarefa", A], [`responsavel:${A}`, "x"]]))).toBeNull();
    expect(parseUseTemplateForm(form([...useBase, ["tarefa", A], [`prazo:${A}`, "2027-02-30"]]))).toBeNull();
  });
});

describe("taskDates", () => {
  it("conta o dia +N do começo e não passa do prazo da missão, como o banco", () => {
    expect(taskDates("2027-03-01", "2027-03-20", 0, 7)).toEqual({ start: "2027-03-01", due: "2027-03-08" });
    expect(taskDates("2027-03-01", "2027-03-10", 8, 14)).toEqual({ start: "2027-03-09", due: "2027-03-10" });
    expect(taskDates("2027-03-01", "2027-03-05", 8, 14)).toEqual({ start: "2027-03-05", due: "2027-03-05" });
    expect(taskDates("2027-03-01", "2027-03-20", null, null)).toEqual({ start: null, due: "2027-03-20" });
    expect(taskDates("2027-12-30", "2028-01-31", 2, 3)).toEqual({ start: "2028-01-01", due: "2028-01-02" });
  });
});

describe("missionDefaults", () => {
  it("começa hoje e o prazo cobre o maior dia +N do modelo", () => {
    expect(missionDefaults("2027-03-01", [{ startOffset: 0, dueOffset: 7 }, { startOffset: 15, dueOffset: 28 }])).toEqual({ start: "2027-03-01", due: "2027-03-29" });
    expect(missionDefaults("2027-03-01", [{ startOffset: 3, dueOffset: null }])).toEqual({ start: "2027-03-01", due: "2027-03-04" });
    expect(missionDefaults("2027-03-01", [])).toEqual({ start: "2027-03-01", due: "2027-03-01" });
  });
});

describe("fitTasks", () => {
  const tasks = [{ id: "a", startOffset: null, dueOffset: 7 }, { id: "b", startOffset: 14, dueOffset: 28 }, { id: "c", startOffset: null, dueOffset: null }];
  it("encurta todos os dias +N em proporção quando o modelo passa do prazo da missão", () => {
    expect(fitTasks("2027-03-01", "2027-03-10", tasks)).toEqual([
      { id: "a", startOffset: null, dueOffset: 2 },
      { id: "b", startOffset: 5, dueOffset: 9 },
      { id: "c", startOffset: null, dueOffset: null },
    ]);
  });
  it("não muda nem estica o modelo que já cabe", () => {
    expect(fitTasks("2027-03-01", "2027-03-29", tasks)).toBeNull();
    expect(fitTasks("2027-03-01", "2027-05-01", tasks)).toBeNull();
    expect(fitTasks("2027-03-01", "2027-03-01", [])).toBeNull();
  });
});

describe("usableTeams", () => {
  const managed = [
    { id: "t1", name: "Equipe B", path: "br.sp.abc.t1", parentName: "ABC" },
    { id: "t2", name: "Equipe A", path: "br.mg.cen.t2", parentName: "Centro" },
  ];
  const lead = (id: string, path: string): TemplateAnchor => ({ id, name: `Liderada ${id}`, key: "team", path, coordinates: false, manager: false });
  it("só as equipes que a pessoa conduz dentro da âncora, sem repetir, por nome", () => {
    expect(usableTeams("br.sp", managed, [lead("t3", "br.sp.abc.t3"), lead("t1", "br.sp.abc.t1"), lead("t4", "br.mg.t4")])).toEqual([
      { id: "t1", name: "Equipe B", parentName: "ABC" },
      { id: "t3", name: "Liderada t3", parentName: null },
    ]);
    expect(usableTeams("br", managed, [])).toEqual([
      { id: "t2", name: "Equipe A", parentName: "Centro" },
      { id: "t1", name: "Equipe B", parentName: "ABC" },
    ]);
    expect(usableTeams("br.sp.abc.t3", managed, [lead("t3", "br.sp.abc.t3")])).toEqual([{ id: "t3", name: "Liderada t3", parentName: null }]);
    expect(usableTeams("br.s", managed, [])).toEqual([]);
  });
});

describe("waitingOn", () => {
  it("os títulos das tarefas que esperam esta, para avisar antes de tirá-la do modelo", () => {
    const tasks = [{ id: "a", title: "Divulgar", after: [] }, { id: "b", title: "Montar", after: ["a"] }, { id: "c", title: "Fechar", after: ["a", "b"] }];
    expect(waitingOn(tasks, "a")).toEqual(["Montar", "Fechar"]);
    expect(waitingOn(tasks, "c")).toEqual([]);
  });
});

// Fatia 13: "Salvar esta missão como modelo".
describe("tpl_from_mission", () => {
  it("vira create_mission_template_from_mission com a missão, a âncora e o título", () => {
    expect(parseTemplateForm(form([["acao", "tpl_from_mission"], ["alvo", M], ["ancora", T], ["titulo", " Mutirão do bairro "]]))).toEqual({
      rpc: "create_mission_template_from_mission",
      args: { p_mission: M, p_anchor: T, p_title: "Mutirão do bairro" },
    });
    expect(parseTemplateForm(form([["acao", "tpl_from_mission"], ["alvo", M], ["ancora", T], ["titulo", "x"]]))).toBeNull();
    expect(parseTemplateForm(form([["acao", "tpl_from_mission"], ["alvo", "x"], ["ancora", T], ["titulo", "Mutirão"]]))).toBeNull();
  });
});

describe("saveAnchors", () => {
  const anchor = (id: string, path: string, coordinates: boolean): TemplateAnchor => ({ id, name: id, key: coordinates ? "state" : "team", path, coordinates, manager: coordinates });
  it("as âncoras que contêm a equipe e onde a pessoa cria modelo, de cima para baixo", () => {
    const anchors = [anchor("sp", "br.sp", true), anchor("mg", "br.mg", true), anchor("eq1", "br.sp.abc.eq1", false), anchor("eq2", "br.sp.abc.eq2", false)];
    expect(saveAnchors({ id: "eq1", path: "br.sp.abc.eq1" }, anchors).map((a) => a.id)).toEqual(["sp", "eq1"]);
    expect(saveAnchors({ id: "eq9", path: "br.sp.abc.eq9" }, anchors).map((a) => a.id)).toEqual(["sp"]);
    expect(saveAnchors({ id: "eq3", path: "br.rj.eq3" }, anchors)).toEqual([]);
  });
});
