import { describe, expect, it } from "vitest";
import { activityDueState, activitySteps, isNationalPending, parseActivityForm, singleList, type Activity } from "./activities";

const ID = "00000000-0000-4000-8000-000000000001";
const PERSON = "00000000-0000-4000-8000-000000000002";

const activity = (over: Partial<Activity> = {}): Activity => ({
  id: ID, title: "Ler", description: null, dueOn: "2026-12-20", status: "open", origin: "house", individual: false, response: null, course: false, required: true, linkNetworks: [], points: 0, badgeName: null, ...over,
});

describe("activitySteps", () => {
  it.each([
    [{}, ["start"]],
    [{ response: "doing" as const }, ["deliver"]],
    [{ individual: true }, ["start", "refuse"]],
    [{ individual: true, response: "doing" as const }, ["deliver", "refuse"]],
    [{ response: "delivered" as const }, []],
    [{ response: "approved" as const }, []],
    [{ status: "closed" as const }, []],
  ])("%o → %o", (over, steps) => {
    expect(activitySteps(activity(over))).toEqual(steps);
  });
});

describe("destaque da Nacional", () => {
  it("vale até a pessoa entregar", () => {
    expect(isNationalPending(activity({ origin: "national" }))).toBe(true);
    expect(isNationalPending(activity({ origin: "national", response: "doing" }))).toBe(true);
    expect(isNationalPending(activity({ origin: "national", response: "delivered" }))).toBe(false);
    expect(isNationalPending(activity({ origin: "national", status: "closed" }))).toBe(false);
    expect(isNationalPending(activity({ origin: "state" }))).toBe(false);
  });
});

describe("activityDueState", () => {
  it.each([
    ["Nacional pendente", { origin: "national" as const }, "pinned"],
    ["Nacional entregue", { origin: "national" as const, response: "delivered" as const }, "delivered"],
    ["aberta", {}, "open"],
    ["iniciada", { response: "doing" as const }, "open"],
    ["optativa", { required: false }, "optional"],
    ["entregue", { response: "delivered" as const }, "delivered"],
    ["entregue e encerrada: ainda dá para aprovar", { response: "delivered" as const, status: "closed" as const }, "delivered"],
    ["entregue e cancelada", { response: "delivered" as const, status: "cancelled" as const }, "finished"],
    ["iniciada e encerrada", { response: "doing" as const, status: "closed" as const }, "finished"],
    ["Nacional encerrada sem entrega", { origin: "national" as const, status: "closed" as const }, "finished"],
    ["aprovada", { response: "approved" as const }, "finished"],
    ["recusada", { individual: true, response: "refused" as const }, "finished"],
  ])("%s", (_name, over, state) => expect(activityDueState(activity(over))).toBe(state));
});

describe("singleList", () => {
  it("uma lista só: a Nacional pendente no topo, depois por prazo, aprovadas no fim", () => {
    const tasks = [
      { id: "t1", dueOn: "2026-12-15", status: "todo" },
      { id: "t2", dueOn: "2026-12-01", status: "approved" },
    ];
    const activities = [activity({ id: "a1", dueOn: "2026-12-18" }), activity({ id: "a2", dueOn: "2026-12-30", origin: "national" })];
    expect(singleList(tasks, activities).map((entry) => entry.item.id)).toEqual(["a2", "t1", "a1", "t2"]);
  });
});

describe("parseActivityForm", () => {
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return data;
  };
  const publish = { acao: "publish", alvo: `${ID}|casa-a`, titulo: " Ler o capítulo ", descricao: "", prazo: "2026-12-20", pessoa: "" };

  it("publicar: a unidade e a casa vêm do alvo", () => {
    expect(parseActivityForm(form(publish))).toEqual({
      action: "publish", rpc: "create_activity",
      args: { p_unit: ID, p_house: "casa-a", p_assignee: null, p_title: "Ler o capítulo", p_description: "", p_due: "2026-12-20" },
    });
    expect(parseActivityForm(form({ ...publish, alvo: `${ID}|`, pessoa: PERSON }))).toMatchObject({ args: { p_house: null, p_assignee: PERSON } });
  });

  it("publicar com medalha (#704): só entra quando escolhida", () => {
    expect(parseActivityForm(form({ ...publish, medalha: PERSON }))).toMatchObject({ args: { p_badge: PERSON } });
    expect(parseActivityForm(form({ ...publish, medalha: "" }))?.args).not.toHaveProperty("p_badge");
    expect(parseActivityForm(form({ ...publish, medalha: "x" }))).toBeNull();
  });

  it("publicar com pontos (#32): só o valor da lista; sem o campo, vale o padrão do banco", () => {
    const points = [0, 5, 10];
    expect(parseActivityForm(form({ ...publish, pontos: "5" }), undefined, points)?.args).toMatchObject({ p_points: 5 });
    expect(parseActivityForm(form({ ...publish, pontos: "0" }), undefined, points)?.args).toMatchObject({ p_points: 0 });
    expect(parseActivityForm(form(publish), undefined, points)?.args).not.toHaveProperty("p_points");
    for (const pontos of ["7", "-5", "5.0", "05", "x"]) expect(parseActivityForm(form({ ...publish, pontos }), undefined, points), pontos).toBeNull();
  });

  it("trocar os pontos leva a atividade e um valor da lista", () => {
    const change = { acao: "points", atividade: ID, pontos: "10" };
    expect(parseActivityForm(form(change), undefined, [0, 10])).toEqual({ action: "points", rpc: "set_activity_points", args: { p_activity: ID, p_points: 10 } });
    expect(parseActivityForm(form({ ...change, pontos: "" }), undefined, [0, 10])).toBeNull();
    expect(parseActivityForm(form({ ...change, pontos: "20" }), undefined, [0, 10])).toBeNull();
  });

  describe("links das redes (#742)", () => {
    const links = { networks: ["youtube", "instagram", "x"], reasons: ["photo_differs", "handle_differs", "link_broken", "other"] };
    const withNetworks = (fields: Record<string, string>, networks: string[]) => {
      const data = form(fields);
      for (const network of networks) data.append("rede", network);
      return data;
    };

    it("publicar pedindo as redes marcadas", () => {
      expect(parseActivityForm(withNetworks(publish, ["youtube", "x"]), links)).toMatchObject({ rpc: "create_activity", networks: ["youtube", "x"] });
      expect(parseActivityForm(form(publish), links)).not.toHaveProperty("networks");
    });

    it.each([
      ["rede fora da config", publish, ["orkut"]],
      ["rede repetida", publish, ["youtube", "youtube"]],
      ["alvo sem casa (Nacional ou estado)", { ...publish, alvo: `${ID}|` }, ["youtube"]],
    ])("recusa: %s", (_, fields, networks) => {
      expect(parseActivityForm(withNetworks(fields, networks), links)).toBeNull();
    });

    it("sem a lista da config, nenhuma rede passa", () => {
      expect(parseActivityForm(withNetworks(publish, ["youtube"]))).toBeNull();
    });

    it("devolver com o motivo da lista fechada", () => {
      const back = { acao: "return", atividade: ID, pessoa: PERSON };
      expect(parseActivityForm(form({ ...back, motivo: "photo_differs" }), links)).toMatchObject({
        rpc: "return_activity_response", args: { p_activity: ID, p_person: PERSON, p_reason: "photo_differs" },
      });
      expect(parseActivityForm(form(back), links)?.args).not.toHaveProperty("p_reason");
      expect(parseActivityForm(form({ ...back, motivo: "texto livre" }), links)).toBeNull();
    });
  });

  it.each([
    [{ acao: "start", atividade: ID }, "start_activity", { p_activity: ID }],
    [{ acao: "deliver", atividade: ID }, "deliver_activity", { p_activity: ID }],
    [{ acao: "refuse", atividade: ID, motivo: "no_time" }, "refuse_activity", { p_activity: ID, p_reason: "no_time" }],
    [{ acao: "approve", atividade: ID, pessoa: PERSON }, "approve_activity_response", { p_activity: ID, p_person: PERSON }],
    [{ acao: "return", atividade: ID, pessoa: PERSON }, "return_activity_response", { p_activity: ID, p_person: PERSON }],
    [{ acao: "due", atividade: ID, prazo: "2026-12-31" }, "set_activity_due", { p_activity: ID, p_due: "2026-12-31" }],
    [{ acao: "close", atividade: ID }, "close_activity", { p_activity: ID }],
    [{ acao: "cancel", atividade: ID }, "cancel_activity", { p_activity: ID }],
  ])("%o", (fields, rpc, args) => {
    expect(parseActivityForm(form(fields))).toMatchObject({ rpc, args });
  });

  it.each([
    [{}],
    [{ acao: "apagar", atividade: ID }],
    [{ acao: "start", atividade: "1; drop" }],
    [{ acao: "refuse", atividade: ID, motivo: "texto livre" }],
    [{ acao: "approve", atividade: ID }],
    [{ ...publish, alvo: "x|casa-a" }],
    [{ ...publish, titulo: "  " }],
    [{ ...publish, prazo: "amanhã" }],
    [{ ...publish, pessoa: "eu" }],
  ])("recusa %o", (fields) => {
    expect(parseActivityForm(form(fields as Record<string, string>))).toBeNull();
  });
});

describe("falta no curso presencial (#741)", () => {
  it("quem faltou não começa nem marca feito", () => {
    const course = { status: "open", response: "doing", course: true, required: true, individual: false } as never;
    expect(activitySteps(course)).toContain("deliver");
    expect(activitySteps(course, true)).not.toContain("deliver");
    expect(activitySteps({ ...(course as object), response: null } as never, true)).not.toContain("start");
  });
});
