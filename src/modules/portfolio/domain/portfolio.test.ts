import { describe, expect, it } from "vitest";
import { embedUrl, linkView, parsePortfolioItem, portfolioTitleMaxLength, youtubeVideoId } from "./portfolio";

const ID = "dQw4w9WgXcQ";
const EMBED = `https://www.youtube-nocookie.com/embed/${ID}`;

describe("youtubeVideoId", () => {
  it.each([
    `https://www.youtube.com/watch?v=${ID}&t=10`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}?si=abc`,
    `https://youtube.com/shorts/${ID}`,
    `https://www.youtube.com/live/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
  ])("tira o id de %s", (url) => {
    expect(youtubeVideoId(url)).toBe(ID);
  });

  it.each([
    `https://youtube.com.golpe.example/watch?v=${ID}`,
    `https://golpe.example/?u=https://youtu.be/${ID}`,
    `https://youtube.com@golpe.example/watch?v=${ID}`,
    `http://youtu.be/${ID}`,
    "https://www.youtube.com/watch?v=curto",
    `https://www.youtube.com/watch?v=${ID}"><script>`,
    `https://www.youtube.com/redirect?q=${ID}`,
    "https://www.youtube.com/@canal",
    "javascript:alert(1)",
  ])("fora da lista ou malformado não vira prévia: %s", (url) => {
    expect(youtubeVideoId(url)).toBeNull();
  });
});

describe("linkView", () => {
  it("o endereço da prévia é montado pelo app, não é o colado", () => {
    expect(embedUrl(ID)).toBe(EMBED);
    expect(linkView(`https://youtu.be/${ID}?autoplay=1`)).toMatchObject({ embed: EMBED });
  });

  it("outro site é link comum, sem prévia", () => {
    expect(linkView("https://www.instagram.com/p/abc")).toEqual({ href: "https://www.instagram.com/p/abc", text: "instagram.com/p/abc", embed: null });
  });

  it.each(["javascript:alert(1)", "data:text/html,<script>", "http://exemplo.org", "https://127.0.0.1/x"])("link perigoso guardado não aparece: %s", (url) => {
    expect(linkView(url)).toBeNull();
  });
});

describe("parsePortfolioItem", () => {
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return data;
  };
  const good = { titulo: "  Meu vídeo ", link: `youtu.be/${ID}`, tipo: "video" };

  it("apara o título e completa o https", () => {
    expect(parsePortfolioItem(form(good))).toEqual({ ok: true, item: { title: "Meu vídeo", url: `https://youtu.be/${ID}`, kind: "video" } });
  });

  it.each([
    [{ ...good, link: "javascript:alert(1)" }, "link"],
    [{ ...good, link: "http://exemplo.org/x" }, "link"],
    [{ ...good, link: "ftp://exemplo.org/x" }, "link"],
    [{ ...good, link: "data:text/html,oi" }, "link"],
    [{ ...good, titulo: "   " }, "title"],
    [{ ...good, titulo: "a".repeat(portfolioTitleMaxLength + 1) }, "title"],
    [{ ...good, tipo: "outro-tipo" }, "kind"],
  ])("recusa %o", (fields, error) => {
    expect(parsePortfolioItem(form(fields))).toEqual({ ok: false, error });
  });
});
