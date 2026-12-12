// Regras dos ciclos na tela (#607): o que o banco devolve, a leitura dos formulários e as datas das janelas
// automáticas, que a tela mostra para a nacional conferir.
import { describe, expect, it } from "vitest";
import {
  autoWindowDates,
  cycleErrorOf,
  cyclesView,
  formatDay,
  parseCycleId,
  parseCycleRows,
  parseDatesForm,
  parseWindowForm,
  parseWindowsAdmin,
  type Cycle,
} from "./cycles";

const ID = "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b";
const row = (over: Record<string, unknown> = {}) => ({
  id: ID,
  number: 1,
  status: "planned",
  planned_start: null,
  planned_end: null,
  started_at: null,
  closed_at: null,
  ...over,
});
const cycle = (over: Partial<Cycle> = {}): Cycle => ({
  id: ID,
  number: 1,
  status: "planned",
  plannedStart: null,
  plannedEnd: null,
  startedAt: null,
  closedAt: null,
  ...over,
});
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

describe("parseCycleRows", () => {
  it("lê os ciclos do banco", () => {
    expect(parseCycleRows([row({ planned_start: "2027-02-01", planned_end: "2027-06-30" })])).toEqual([
      cycle({ plannedStart: "2027-02-01", plannedEnd: "2027-06-30" }),
    ]);
  });

  it("recusa estado desconhecido", () => {
    expect(() => parseCycleRows([row({ status: "paused" })])).toThrow();
  });
});

describe("cyclesView", () => {
  it("separa o em andamento, o planejado e o último fechado", () => {
    const view = cyclesView([
      cycle({ id: "a", number: 1, status: "closed" }),
      cycle({ id: "b", number: 2, status: "closed" }),
      cycle({ id: "c", number: 3, status: "running" }),
      cycle({ id: "d", number: 4, status: "planned" }),
    ]);
    expect(view.running?.id).toBe("c");
    expect(view.planned?.id).toBe("d");
    expect(view.lastClosed?.id).toBe("b");
    expect(view.canReopen).toBe(false);
  });

  it("reabrir só sem ciclo em andamento", () => {
    expect(cyclesView([cycle({ status: "closed" })]).canReopen).toBe(true);
    expect(cyclesView([]).canReopen).toBe(false);
  });
});

describe("parseWindowsAdmin", () => {
  it("lê os modos e o estado calculado", () => {
    expect(parseWindowsAdmin([{ registration_mode: "auto", swap_mode: "open", registration_open: false, swap_open: true }])).toEqual({
      registration: { mode: "auto", open: false },
      swap: { mode: "open", open: true },
    });
  });

  it("sem linha, nulo", () => {
    expect(parseWindowsAdmin([])).toBeNull();
  });
});

describe("cycleErrorOf", () => {
  it("traduz os códigos do banco", () => {
    expect(cycleErrorOf({ code: "42501" })).toBe("forbidden");
    expect(cycleErrorOf({ code: "22023" })).toBe("invalid");
    expect(cycleErrorOf({ code: "C7801" })).toBe("planned_exists");
    expect(cycleErrorOf({ code: "C7802" })).toBe("running_exists");
    expect(cycleErrorOf({ code: "C7803" })).toBe("wrong_state");
    expect(cycleErrorOf({ code: "XX000" })).toBe("failed");
    expect(cycleErrorOf(null)).toBe("failed");
  });
});

describe("parseDatesForm", () => {
  it("datas vazias são nulas: o calendário é opcional", () => {
    expect(parseDatesForm(form({ inicio: "", fim: "" }))).toEqual({ start: null, end: null });
    expect(parseDatesForm(form({}))).toEqual({ start: null, end: null });
  });

  it("aceita início e fim, ou só um deles", () => {
    expect(parseDatesForm(form({ inicio: "2027-02-01", fim: "2027-06-30" }))).toEqual({ start: "2027-02-01", end: "2027-06-30" });
    expect(parseDatesForm(form({ inicio: "2027-02-01" }))).toEqual({ start: "2027-02-01", end: null });
  });

  it("recusa data inválida e fim antes do início", () => {
    expect(parseDatesForm(form({ inicio: "2027-02-30" }))).toBeNull();
    expect(parseDatesForm(form({ inicio: "01/02/2027" }))).toBeNull();
    expect(parseDatesForm(form({ inicio: "2027-02-01", fim: "2027-02-01" }))).toBeNull();
    expect(parseDatesForm(form({ inicio: "2027-02-01", fim: "2027-01-31" }))).toBeNull();
  });
});

describe("parseCycleId", () => {
  it("só um uuid", () => {
    expect(parseCycleId(form({ ciclo: ID }))).toBe(ID);
    expect(parseCycleId(form({ ciclo: "1" }))).toBeNull();
    expect(parseCycleId(form({}))).toBeNull();
  });
});

describe("parseWindowForm", () => {
  it("só janelas e modos conhecidos", () => {
    expect(parseWindowForm(form({ janela: "swap", modo: "auto" }))).toEqual({ kind: "swap", mode: "auto" });
    expect(parseWindowForm(form({ janela: "registration", modo: "closed" }))).toEqual({ kind: "registration", mode: "closed" });
    expect(parseWindowForm(form({ janela: "outra", modo: "open" }))).toBeNull();
    expect(parseWindowForm(form({ janela: "swap", modo: "talvez" }))).toBeNull();
  });
});

describe("autoWindowDates", () => {
  it("cadastro de 1 mês antes do início; troca de 7 dias antes a 7 dias depois", () => {
    expect(autoWindowDates("2027-03-10")).toEqual({ registrationFrom: "2027-02-10", swapFrom: "2027-03-03", swapTo: "2027-03-17" });
  });

  it("vira o mês e o ano", () => {
    expect(autoWindowDates("2027-01-03")).toEqual({ registrationFrom: "2026-12-03", swapFrom: "2026-12-27", swapTo: "2027-01-10" });
  });

  it("mês mais curto: o último dia dele, como no banco", () => {
    expect(autoWindowDates("2027-03-31").registrationFrom).toBe("2027-02-28");
  });
});

describe("formatDay", () => {
  it("dia/mês/ano", () => {
    expect(formatDay("2027-03-10")).toBe("10/03/2027");
  });
});
