import { describe, expect, it } from "vitest";
import { ganttLayout, type GanttRow } from "./gantt-layout";

const scale = { dayWidthPx: 10, rowHeightPx: 40, barHeightPx: 20, headerHeightPx: 30, arrowGapPx: 6 };
const row = (id: string, start: string, dueOn: string, dependsOn: string[] = [], threatenedBy: string[] = []): GanttRow => ({ task: { id, dueOn, dependsOn }, start, threatenedBy });
// 2026-12-14 é segunda-feira: o eixo começa nela.
const dates = { today: "2026-12-16", missionDue: "2026-12-24" };

describe("ganttLayout: eixo", () => {
  const layout = ganttLayout([row("a", "2026-12-15", "2026-12-17")], dates, scale);

  it("vai da segunda antes do primeiro dia ao domingo depois do último", () => {
    expect([layout.firstDay, layout.lastDay]).toEqual(["2026-12-14", "2026-12-27"]);
    expect(layout.width).toBe(14 * 10);
  });
  it("uma marca por segunda-feira", () => expect(layout.weeks).toEqual([{ date: "2026-12-14", x: 0 }, { date: "2026-12-21", x: 70 }]));
  it("hoje no começo do dia; prazo da missão no fim do dia", () => expect([layout.todayX, layout.missionDueX]).toEqual([20, 110]));
  it("altura: cabeçalho e uma linha por tarefa", () => expect(layout.height).toBe(30 + 40));
  it("hoje e prazo da missão alargam o eixo", () => {
    const wide = ganttLayout([row("a", "2026-12-15", "2026-12-17")], { today: "2026-12-01", missionDue: "2027-01-05" }, scale);
    expect([wide.firstDay, wide.lastDay]).toEqual(["2026-11-30", "2027-01-10"]);
  });
  it("sem tarefas, só a semana de hoje até o prazo da missão", () => {
    const empty = ganttLayout([], dates, scale);
    expect([empty.firstDay, empty.lastDay, empty.bars]).toEqual(["2026-12-14", "2026-12-27", []]);
  });
});

describe("ganttLayout: barras", () => {
  it("do começo do início ao fim do prazo, centrada na linha", () => {
    const layout = ganttLayout([row("a", "2026-12-14", "2026-12-14"), row("b", "2026-12-15", "2026-12-18")], dates, scale);
    expect(layout.bars).toEqual([
      { id: "a", row: 0, x: 0, y: 40, width: 10, height: 20 },
      { id: "b", row: 1, x: 10, y: 80, width: 40, height: 20 },
    ]);
  });
});

describe("ganttLayout: largura mínima da barra (revisão do #727)", () => {
  const wide = { ...scale, minBarWidthPx: 25 };
  it("a tarefa de um dia não vira ponto; a seta sai do fim desenhado", () => {
    const layout = ganttLayout([row("a", "2026-12-15", "2026-12-15"), row("b", "2026-12-20", "2026-12-22", ["a"])], dates, wide);
    expect(layout.bars[0]?.width).toBe(25);
    expect(layout.arrows[0]?.points[0]).toEqual([10 + 25, 30 + 10 + 10]);
  });
  it("a barra mais longa que o mínimo fica como está", () => expect(ganttLayout([row("a", "2026-12-15", "2026-12-17")], dates, wide).bars[0]?.width).toBe(30));
  it("o eixo cobre a barra mínima que passa do último domingo", () => {
    const layout = ganttLayout([row("a", "2026-12-27", "2026-12-27")], dates, wide);
    expect(layout.width).toBe(13 * 10 + 25);
  });
});

describe("ganttLayout: setas", () => {
  it("com folga: sai do fim da anterior, desce e entra no começo da seguinte", () => {
    const layout = ganttLayout([row("a", "2026-12-14", "2026-12-15"), row("b", "2026-12-18", "2026-12-20", ["a"])], dates, scale);
    expect(layout.arrows).toEqual([
      { from: "a", to: "b", isConflict: false, points: [[20, 50], [26, 50], [26, 90], [40, 90]] },
    ]);
  });
  it("sem folga: contorna pela divisa de cima da linha seguinte e marca conflito quando a anterior ameaça a seguinte", () => {
    const layout = ganttLayout([row("a", "2026-12-14", "2026-12-17"), row("b", "2026-12-16", "2026-12-20", ["a"], ["a"])], dates, scale);
    expect(layout.arrows).toEqual([
      { from: "a", to: "b", isConflict: true, points: [[40, 50], [46, 50], [46, 70], [14, 70], [14, 90], [20, 90]] },
    ]);
  });
  it("anterior que vence depois do início, mas já terminou, não é conflito (mesma regra do risco)", () => {
    const layout = ganttLayout([row("a", "2026-12-14", "2026-12-17"), row("b", "2026-12-16", "2026-12-20", ["a"])], dates, scale);
    expect(layout.arrows[0]?.isConflict).toBe(false);
  });
  it("encostadas (vence num dia, começa no seguinte) não é conflito", () => {
    const layout = ganttLayout([row("a", "2026-12-14", "2026-12-15"), row("b", "2026-12-16", "2026-12-20", ["a"])], dates, scale);
    expect(layout.arrows[0]?.isConflict).toBe(false);
  });
  it("ligação para tarefa que não está no gráfico não vira seta", () =>
    expect(ganttLayout([row("b", "2026-12-16", "2026-12-20", ["fora"])], dates, scale).arrows).toEqual([]));
});
