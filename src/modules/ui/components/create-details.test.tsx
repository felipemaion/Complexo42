import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CreateDetails } from "./create-details";

const render = (open?: boolean) =>
  renderToStaticMarkup(
    <CreateDetails label="Criar medalha" closeLabel="Fechar" open={open}>
      <form aria-label="Criar medalha" />
    </CreateDetails>,
  );

describe("CreateDetails (B4)", () => {
  it("nasce recolhido, com o botão + Criar", () => {
    const html = render();
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(html).toContain('<span aria-hidden="true">+ </span>Criar medalha');
  });
  it("aberto depois de um envio recusado, oferece fechar", () => {
    expect(render(true)).toMatch(/<details[^>]* open/);
    expect(render(true)).toContain("Fechar");
  });
});
