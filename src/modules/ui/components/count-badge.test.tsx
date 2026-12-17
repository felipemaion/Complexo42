import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CountBadge } from "./count-badge";

const render = (count: number) => renderToStaticMarkup(<CountBadge count={count} one="pedido de contato" many="pedidos de contato" />);

describe("CountBadge (#591, #637)", () => {
  it("some no zero", () => expect(render(0)).toBe(""));
  it("número visível e o que ele é para o leitor de tela", () => {
    expect(render(1)).toContain(">1</span><span class=\"sr-only\"> pedido de contato</span>");
    expect(render(2)).toContain("pedidos de contato");
  });
  it("passa de 99", () => expect(render(120)).toContain(">99+</span>"));
});
