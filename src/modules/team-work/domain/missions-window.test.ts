import { describe, expect, it } from "vitest";
import { missionsWindow, parseShown } from "./missions-window";
import { addDays } from "./schedule";

// Quarta-feira; a semana começa na segunda, 04/01.
const today = "2027-01-06";
const MONDAY = "2027-01-04";
const make = (prefix: string, count: number, first: string) => Array.from({ length: count }, (_, i) => ({ id: `${prefix}${i}`, title: `${prefix}${i}`, teamId: "t", dueOn: addDays(first, i) }));
const lateOf = (count: number) => make("v", count, addDays(MONDAY, -count));
const ids = (window: ReturnType<typeof missionsWindow>) => window.missions.map((mission) => mission.id);

describe("missionsWindow (#836)", () => {
  it("cabendo tudo em uma página, mostra tudo por prazo, e abre a primeira da semana em diante", () => {
    const window = missionsWindow([...make("f", 2, MONDAY), ...lateOf(3)], today);
    expect(ids(window)).toEqual(["v0", "v1", "v2", "f0", "f1"]);
    expect(window.openId).toBe("f0");
    expect([window.late.nextId, window.upcoming.nextId]).toEqual([null, null]);
  });

  it("com muitas antigas, as desta semana aparecem, e a contagem diz quantas ficaram de fora", () => {
    const window = missionsWindow([...lateOf(25), ...make("f", 3, MONDAY)], today);
    expect(ids(window)).toEqual(["f0", "f1", "f2"]);
    expect(window.late).toEqual({ total: 25, shown: 0, nextId: "v5" });
  });

  it("a segunda-feira desta semana, mesmo já vencida, não conta como antiga", () => {
    const window = missionsWindow([...lateOf(25), ...make("f", 1, MONDAY)], today);
    expect(ids(window)).toEqual(["f0"]);
  });

  it("as antigas entram da mais recente para trás, acima do que já estava, sem trocar a que está aberta", () => {
    const all = [...lateOf(25), ...make("f", 3, MONDAY)];
    const first = missionsWindow(all, today, { late: 20 });
    expect(ids(first)).toHaveLength(23);
    expect(ids(first)[0]).toBe("v5");
    expect(first.late).toEqual({ total: 25, shown: 20, nextId: "v0" });
    expect(first.openId).toBe("f0");
    expect(missionsWindow(all, today, { late: 40 }).late).toEqual({ total: 25, shown: 25, nextId: null });
  });

  it("só futuras: 20 por vez, e a página seguinte mantém as anteriores", () => {
    const all = make("f", 45, MONDAY);
    const first = missionsWindow(all, today);
    expect(first.upcoming).toEqual({ total: 45, shown: 20, nextId: "f20" });
    const second = missionsWindow(all, today, { upcoming: 40 });
    expect(ids(second).slice(0, 20)).toEqual(ids(first));
    expect(second.upcoming.nextId).toBe("f40");
    expect(missionsWindow(all, today, { upcoming: 60 }).upcoming).toEqual({ total: 45, shown: 45, nextId: null });
  });

  it("só antigas: elas são a lista, e a aberta não muda quando chegam mais", () => {
    const all = lateOf(25);
    const window = missionsWindow(all, today);
    expect(ids(window)).toHaveLength(20);
    expect(window.openId).toBe("v5");
    expect(missionsWindow(all, today, { late: 40 }).openId).toBe("v5");
  });

  it("sem missão, nada", () => {
    expect(missionsWindow([], today)).toMatchObject({ missions: [], openId: null });
  });
});

describe("parseShown", () => {
  it("arredonda para páginas inteiras e ignora o resto", () => {
    expect([undefined, "", "0", "x", "-20", "1e3", "123456"].map(parseShown)).toEqual(Array.from({ length: 7 }, () => undefined));
    expect(["1", "20", "21"].map(parseShown)).toEqual([20, 20, 40]);
  });
});
