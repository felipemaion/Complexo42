import { describe, expect, it } from "vitest";
import { canArchiveTemplate, holdsAnchor, offeredSpheres, parseTemplateForm, splitTemplates, summarizeSpheres, type TemplateAnchor, type TemplateSummary } from "./templates";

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
