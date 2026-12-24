import { describe, expect, it } from "vitest";
import { pendingCards } from "./pending-queues";

const all = ["waitlist", "messageReports", "missions", "academy", "teams", "nationalSeries", "skillsQueue"] as const;

describe("pendingCards", () => {
  it("um cartão por fila com o que esperar, na ordem fixa, cada um com o destino da fila", () => {
    const cards = pendingCards(new Map([["skills", 2], ["waitlist", 5], ["deliveries", 1], ["academy", 3], ["swaps", 4], ["relocations", 7], ["series", 8], ["reports", 6]]), all);
    expect(cards!.map((c) => [c.queue, c.total, c.href])).toEqual([
      ["waitlist", 5, "/coordenacao/espera"],
      ["reports", 6, "/coordenacao/denuncias"],
      ["deliveries", 1, "/coordenacao/missoes?aprovar=1"],
      ["academy", 3, "/coordenacao/participacao"],
      ["swaps", 4, "/coordenacao/equipes"],
      ["relocations", 7, "/coordenacao/remanejamentos"],
      ["series", 8, "/coordenacao/series"],
      ["skills", 2, "/coordenacao/habilidades"],
    ]);
  });

  it("fila zerada ou sem o comando na tela não vira cartão", () => {
    expect(pendingCards(new Map([["waitlist", 0], ["skills", 2], ["deliveries", 1]]), ["waitlist", "missions"])).toEqual([{ queue: "deliveries", total: 1, cap: null, href: "/coordenacao/missoes?aprovar=1" }]);
  });

  it("acima do teto da lista marca que a fila mostra só parte", () => {
    const cards = pendingCards(new Map([["reports", 201], ["skills", 200], ["academy", 301], ["waitlist", 900]]), all);
    expect(cards!.map((c) => [c.queue, c.total, c.cap])).toEqual([["waitlist", 900, null], ["reports", 201, 200], ["academy", 301, 300], ["skills", 200, null]]);
  });

  it("tela sem nenhuma fila (coordenação de casa): null, para nem mostrar a seção", () => {
    expect(pendingCards(new Map([["waitlist", 3]]), ["news", "peopleSearch"])).toBeNull();
  });
});
