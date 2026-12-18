import { describe, expect, it } from "vitest";
import { decryptWith, encryptWith } from "@/server/crypto/field";
import { importKeyring } from "@/server/crypto/keys";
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
    expect(linkCipherRow("a1", "p1", "youtube")).toBe("a1_p1_youtube");
  });

  // A cifra de verdade recusa contexto fora de `[A-Za-z0-9_-]` (o `:` derrubava o envio no E2E da parte 3).
  it("serve de contexto para a cifra de verdade, e o link de outra linha não decifra", async () => {
    const keyring = await importKeyring({ currentVersion: 1, fieldKeys: new Map([[1, crypto.getRandomValues(new Uint8Array(32))]]), blindIndexKey: crypto.getRandomValues(new Uint8Array(32)) });
    const activity = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
    const person = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
    const here = { table: "activity_response_links", column: "url_enc", rowId: linkCipherRow(activity, person, "kwai") };
    const sealed = await encryptWith(keyring, "https://www.kwai.com/@perfil", here);
    await expect(decryptWith(keyring, sealed, here)).resolves.toBe("https://www.kwai.com/@perfil");
    await expect(decryptWith(keyring, sealed, { ...here, rowId: linkCipherRow(activity, person, "x") })).rejects.toThrow();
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
