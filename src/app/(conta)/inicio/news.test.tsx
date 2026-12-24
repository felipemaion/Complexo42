import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { instance } from "@config/instance";
import type { NewsEntry } from "@/modules/houses";

vi.mock("./actions", () => ({ markNewsReadAction: "/ler" }));

const { NewsArea } = await import("./news");

const [house] = instance.houses;
type Invite = Extract<NewsEntry, { kind: "courses" }>["courses"][number];
const invite = (over: Partial<Invite> = {}): Invite => ({
  id: "c1", title: "Panfletagem <b>", house: house!.id, format: "in_person", dueOn: "2027-01-20", place: "Auditório da sede",
  startsAt: "2027-01-20T22:00:00+00:00", endsAt: "2027-01-21T00:00:00+00:00", points: 0, badgeName: null, ...over,
});
const render = (courses: Invite[], more = 0) => renderToStaticMarkup(<NewsArea entries={[{ kind: "courses", courses, more }]} />);

describe("curso aberto em Novidades (#746)", () => {
  it("diz o curso, a casa, quando e onde, com link para o curso em Minha casa", () => {
    const html = render([invite()]);
    expect(html).toContain("Panfletagem &lt;b&gt;");
    expect(html).toContain(instance.courses.fromHouse.replace("{house}", house!.name));
    expect(html).toContain("Presencial · 20/01/2027, das 19:00 às 21:00");
    expect(html).toContain("Local: Auditório da sede");
    expect(html).toContain("Cursos abertos de outras casas");
    expect(html).toContain(instance.courses.newsHint);
    expect(html).toContain('href="/casa#curso-c1"');
  });

  it("no vídeo, o prazo no lugar do horário", () =>
    expect(render([invite({ format: "video", place: null, startsAt: null, endsAt: null })])).toContain("Vídeo, para fazer até 20/01/2027"));

  it("a aula online diz que é online", () =>
    expect(render([invite({ format: "online", place: null })])).toContain("Aula online · 20/01/2027, das 19:00 às 21:00"));

  it("diz quanto o curso vale, como em Minha casa; sem pontos e sem medalha, nada", () => {
    expect(render([invite({ points: 20 })])).toContain("Vale 20 pontos");
    expect(render([invite({ points: 20, badgeName: "Oratória" })])).toContain("Vale 20 pontos e a medalha Oratória");
    expect(render([invite()])).not.toContain('data-testid="worth"');
  });

  it("com mais cursos, leva à lista", () => {
    expect(render([invite()], 2)).toContain("Ver mais cursos (2)");
    expect(render([invite()])).not.toContain('href="/casa#cursos"');
  });
});
