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
