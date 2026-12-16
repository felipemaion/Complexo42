// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { OpenHashTarget, openAround } from "./open-hash-target";

// O Safari não abre o <details> recolhido quando o link aponta para algo dentro dele (#730): a tela abre.
describe("abrir o <details> do alvo do link", () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
    window.location.hash = "";
  });

  const page = () => {
    document.body.innerHTML = `
      <details id="fora"><summary>Missão</summary>
        <details id="dentro"><summary>Tarefas</summary><ul><li id="tarefa-1">Tarefa</li></ul></details>
      </details>
      <details id="outra"><summary>Outra</summary><p id="tarefa-2">x</p></details>`;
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

  it("no carregamento e quando a âncora muda", async () => {
    const el = page();
    window.location.hash = "#tarefa-1";
    render(createElement(OpenHashTarget));
    expect(el("dentro").open).toBe(true);
    window.location.hash = "#tarefa-2";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(el("outra").open).toBe(true);
  });
});
