// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OpenHashTarget, openAround } from "./open-hash-target";

// O Safari não abre o <details> recolhido quando o link aponta para algo dentro dele (#730): a tela abre.
describe("abrir o <details> do alvo do link", () => {
  const scroll = vi.fn();
  beforeEach(() => {
    // O jsdom não implementa a rolagem.
    Element.prototype.scrollIntoView = scroll;
  });
  afterEach(() => {
    cleanup();
    document.body.replaceChildren();
    window.location.hash = "";
    scroll.mockClear();
  });

  const node = (tag: string, id: string, ...children: Node[]) => {
    const el = document.createElement(tag);
    el.id = id;
    el.append(...children);
    return el;
  };
  // <details fora> <details dentro> <li tarefa-1> </details> </details> <details outra> <p tarefa-2> </details>
  const page = () => {
    document.body.append(
      node("details", "fora", node("summary", ""), node("details", "dentro", node("summary", ""), node("li", "tarefa-1"))),
      node("details", "outra", node("summary", ""), node("p", "tarefa-2")),
    );
    return (id: string) => document.getElementById(id) as HTMLDetailsElement;
  };

  it("abre todos os <details> em volta do alvo, e só eles", () => {
    const el = page();
    openAround("#tarefa-1");
    expect(el("dentro").open).toBe(true);
    expect(el("fora").open).toBe(true);
    expect(el("outra").open).toBe(false);
  });

  it("ignora âncora vazia, inexistente ou inválida", () => {
    const el = page();
    for (const hash of ["", "#", "#nao-existe", "#%E0%A4%A", "#a b"]) openAround(hash);
    expect([el("fora").open, el("dentro").open, el("outra").open]).toEqual([false, false, false]);
  });

  it("no carregamento e quando a âncora muda, levando a tela até o alvo", () => {
    const el = page();
    window.location.hash = "#tarefa-1";
    render(createElement(OpenHashTarget));
    expect(el("dentro").open).toBe(true);
    window.location.hash = "#tarefa-2";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(el("outra").open).toBe(true);
    expect(scroll).toHaveBeenCalled();
  });
});
