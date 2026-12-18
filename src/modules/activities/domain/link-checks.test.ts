import { describe, expect, it } from "vitest";
import { linkCipherRow, linkOnHosts, parseActivityLinks, profileLinksFor, type LinkNetwork } from "./link-checks";

const networks: LinkNetwork[] = [
  { key: "youtube", label: "YouTube", hosts: ["youtube.com", "www.youtube.com"] },
  { key: "instagram", label: "Instagram", hosts: ["instagram.com", "www.instagram.com"] },
  { key: "tiktok", label: "TikTok", hosts: ["tiktok.com", "www.tiktok.com", "vm.tiktok.com"] },
];

describe("linkOnHosts: a mesma regra do link do curso", () => {
  const hosts = ["instagram.com", "www.instagram.com"];

  it("aceita https no host da rede, com porta, caminho, busca ou âncora", () => {
    expect(linkOnHosts("https://instagram.com/perfil", hosts)).toBe(true);
    expect(linkOnHosts("https://www.instagram.com", hosts)).toBe(true);
    expect(linkOnHosts("https://instagram.com:443/perfil?x=1#a", hosts)).toBe(true);
  });

  it("aceita o @ no caminho (TikTok)", () => {
    expect(linkOnHosts("https://www.tiktok.com/@perfil", ["www.tiktok.com"])).toBe(true);
  });

  it("recusa host que só começa igual, @ antes do host, http, espaço e link longo", () => {
    expect(linkOnHosts("https://instagram.com.golpe.example/perfil", hosts)).toBe(false);
    expect(linkOnHosts("https://instagram.com@golpe.example/perfil", hosts)).toBe(false);
    expect(linkOnHosts("http://instagram.com/perfil", hosts)).toBe(false);
    expect(linkOnHosts("https://instagram.com/per fil", hosts)).toBe(false);
    expect(linkOnHosts(`https://instagram.com/${"a".repeat(300)}`, hosts)).toBe(false);
    expect(linkOnHosts("https://golpe.example/instagram.com", hosts)).toBe(false);
  });
});

describe("parseActivityLinks", () => {
  it("lê um link por rede pedida, sem espaços nas pontas", () => {
    const parsed = parseActivityLinks({ link_youtube: " https://youtube.com/@perfil ", link_instagram: "https://instagram.com/perfil" }, ["youtube", "instagram"], networks);
    expect(parsed).toEqual({ ok: true, links: { youtube: "https://youtube.com/@perfil", instagram: "https://instagram.com/perfil" } });
  });

  it("campo vazio fica de fora (a entrega é que exige todos)", () => {
    expect(parseActivityLinks({ link_youtube: "https://youtube.com/@perfil", link_instagram: "" }, ["youtube", "instagram"], networks)).toEqual({
      ok: true,
      links: { youtube: "https://youtube.com/@perfil" },
    });
  });

  it("aponta as redes com link inválido e ignora as não pedidas", () => {
    expect(
      parseActivityLinks({ link_youtube: "https://instagram.com/perfil", link_instagram: "https://instagram.com/perfil", link_tiktok: "lixo" }, ["youtube", "instagram"], networks),
    ).toEqual({ ok: false, invalid: ["youtube"] });
  });

  it("nada preenchido é inválido", () => {
    expect(parseActivityLinks({}, ["youtube"], networks)).toEqual({ ok: false, invalid: [] });
  });
});

describe("linkCipherRow", () => {
  it("o contexto da cifra é a linha: atividade, pessoa e rede", () => {
    expect(linkCipherRow("a1", "p1", "youtube")).toBe("a1:p1:youtube");
  });
});

describe("profileLinksFor: o botão \"Usar os do meu perfil\"", () => {
  const profile = ["https://www.instagram.com/perfil", "https://site.com/eu", "https://www.tiktok.com/@perfil", "https://instagram.com/outro"];

  it("leva para cada rede pedida o primeiro link do perfil no host dela", () => {
    expect(profileLinksFor(profile, ["instagram", "tiktok", "youtube"], networks)).toEqual({
      instagram: "https://www.instagram.com/perfil",
      tiktok: "https://www.tiktok.com/@perfil",
    });
  });

  it("rede não pedida ou link fora dos hosts fica de fora", () => {
    expect(profileLinksFor(profile, ["youtube"], networks)).toEqual({});
    expect(profileLinksFor(["https://instagram.com.golpe.com/x"], ["instagram"], networks)).toEqual({});
  });
});
