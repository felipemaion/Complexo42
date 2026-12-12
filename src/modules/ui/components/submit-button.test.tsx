import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

let pending = false;
vi.mock("react-dom", async (original) => ({ ...(await original<object>()), useFormStatus: () => ({ pending }) }));
const { SubmitButton } = await import("./submit-button");

const render = () => renderToStaticMarkup(<SubmitButton className="btn" pendingLabel="Salvando…">Salvar</SubmitButton>);

describe("SubmitButton (#607)", () => {
  beforeEach(() => {
    pending = false;
  });
  it("parado: o rótulo e o botão ativo", () => {
    const html = render();
    expect(html).toContain("Salvar");
    expect(html).not.toContain('disabled=""');
    expect(html).toContain('type="submit"');
  });
  it("enviando: desabilitado (sem clique duplo) e diz que está salvando", () => {
    pending = true;
    const html = render();
    expect(html).toContain("Salvando…");
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-busy="true"');
  });
});

describe("nome para o leitor de tela (#527)", () => {
  const named = () => renderToStaticMarkup(<SubmitButton className="btn" pendingLabel="Salvando…" name="Aprovar: Ana">Aprovar</SubmitButton>);
  it("parado, diz sobre o que age; enviando, vale o texto", () => {
    pending = false;
    expect(named()).toContain('aria-label="Aprovar: Ana"');
    pending = true;
    expect(named()).not.toContain("aria-label");
  });
});

// O mesmo nome, pela propriedade do HTML (#636).
describe("aria-label (#636)", () => {
  const labelled = () => renderToStaticMarkup(<SubmitButton className="btn" pendingLabel="Salvando…" aria-label="Recusar: Ana">Recusar</SubmitButton>);
  it("vale como o `name` e também sai durante o envio", () => {
    pending = false;
    expect(labelled()).toContain('aria-label="Recusar: Ana"');
    pending = true;
    expect(labelled()).not.toContain("aria-label");
  });
});
