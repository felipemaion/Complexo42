// "Ver os links" (#742): a leitura dos links acontece no GET da página e fica registrada para a pessoa, com o limite por
// hora. O link não pode ser pré-carregado: um prefetch leria os links de todos da fila sem ninguém clicar.
import Link from "next/link";
import { describe, expect, it } from "vitest";
import { ViewLinksLink } from "./view-links";

describe("ViewLinksLink", () => {
  it("leva à leitura da pessoa, sem prefetch", () => {
    const element = ViewLinksLink({ activityId: "a1", personId: "p1", name: "Ana", label: "Ver os links" });
    expect(element.type).toBe(Link);
    expect(element.props).toMatchObject({ prefetch: false, href: "/coordenacao/atividades/a1?links=p1#pessoa-p1", "aria-label": "Ver os links: Ana" });
  });
});
