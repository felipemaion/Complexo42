// Tela das regiões (#528): quais estados a pessoa redesenha, os links da tela e a leitura dos pedidos.
import { describe, expect, it } from "vitest";
import {
  REGIONS_PATH,
  REGION_FIELDS,
  coverageStates,
  isOwnEmail,
  parseCoordinatorRequest,
  parseCreateRegionRequest,
  regionNameLength,
  regionsErrorHref,
  regionsHref,
} from "./regions";

const STATE = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const REGION = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

const states = [
  { id: "a", name: "Estado A", path: "br.ea" },
  { id: "b", name: "Estado B", path: "br.eb" },
];

function form(fields: Record<string, string>) {
  return { get: (name: string) => fields[name] ?? null };
}

describe("coverageStates", () => {
  it("o gestor do estado vê só o seu estado", () => {
    expect(coverageStates(states, ["br.ea"]).map((s) => s.id)).toEqual(["a"]);
  });

  it("o gestor nacional vê todos os estados", () => {
    expect(coverageStates(states, ["br"]).map((s) => s.id)).toEqual(["a", "b"]);
  });

  it("quem só é gestor de uma região não vê estado nenhum", () => {
    expect(coverageStates(states, ["br.ea.regiao"])).toEqual([]);
  });

  it("caminho com o mesmo começo não conta como estar acima (br.e não está acima de br.ea)", () => {
    expect(coverageStates(states, ["br.e"])).toEqual([]);
  });
});

describe("regionsHref", () => {
  it("leva o estado e, se houver, a região na URL (só ids, nada pessoal)", () => {
    expect(regionsHref(STATE)).toBe(`${REGIONS_PATH}?estado=${STATE}`);
    expect(regionsHref(STATE, REGION)).toBe(`${REGIONS_PATH}?estado=${STATE}&regiao=${REGION}`);
  });
});

describe("regionsErrorHref", () => {
  it("volta ao estado com o código do erro", () => {
    expect(regionsErrorHref(STATE, "forbidden")).toBe(`${REGIONS_PATH}?estado=${STATE}&erro=forbidden`);
  });

  it("sem estado no pedido, a URL continua válida", () => {
    expect(regionsErrorHref(null, "failed")).toBe(`${REGIONS_PATH}?erro=failed`);
  });
});

describe("regionNameLength", () => {
  it("conta code points como o char_length do banco", () => {
    expect(regionNameLength("Zona 🌳")).toBe(6);
    expect("Zona 🌳".length).toBe(7);
  });

  it("80 emojis cabem no limite (o .length daria 160)", () => {
    const parsed = parseCreateRegionRequest(form({ [REGION_FIELDS.state]: STATE, [REGION_FIELDS.name]: "🌳".repeat(80) }));
    expect(parsed.ok).toBe(true);
  });
});

describe("parseCreateRegionRequest", () => {
  it("lê o estado e o nome aparado", () => {
    expect(parseCreateRegionRequest(form({ [REGION_FIELDS.state]: STATE, [REGION_FIELDS.name]: "  Região nova " }))).toEqual({
      ok: true,
      request: { stateId: STATE, name: "Região nova" },
    });
  });

  it("nome curto ou longo demais → invalid_name", () => {
    expect(parseCreateRegionRequest(form({ [REGION_FIELDS.state]: STATE, [REGION_FIELDS.name]: " x " }))).toEqual({ ok: false, error: "invalid_name" });
    expect(parseCreateRegionRequest(form({ [REGION_FIELDS.state]: STATE, [REGION_FIELDS.name]: "a".repeat(81) }))).toEqual({
      ok: false,
      error: "invalid_name",
    });
  });

  it("estado que não é um id → failed", () => {
    expect(parseCreateRegionRequest(form({ [REGION_FIELDS.state]: "x", [REGION_FIELDS.name]: "Região" }))).toEqual({ ok: false, error: "failed" });
  });
});

describe("parseCoordinatorRequest", () => {
  it("lê o e-mail normalizado e a região", () => {
    expect(parseCoordinatorRequest(form({ [REGION_FIELDS.email]: " Pessoa@Exemplo.org ", [REGION_FIELDS.region]: REGION }))).toEqual({
      ok: true,
      request: { email: "pessoa@exemplo.org", regionId: REGION },
    });
  });

  it("e-mail inválido → invalid_email; região que não é um id → failed", () => {
    expect(parseCoordinatorRequest(form({ [REGION_FIELDS.email]: "sem-arroba", [REGION_FIELDS.region]: REGION }))).toEqual({
      ok: false,
      error: "invalid_email",
    });
    expect(parseCoordinatorRequest(form({ [REGION_FIELDS.email]: "a@exemplo.org", [REGION_FIELDS.region]: "x" }))).toEqual({
      ok: false,
      error: "failed",
    });
  });
});

describe("isOwnEmail", () => {
  it("compara sem diferença de maiúsculas e espaços", () => {
    expect(isOwnEmail("pessoa@exemplo.org", " Pessoa@Exemplo.org")).toBe(true);
  });

  it("outro e-mail, ou sessão sem e-mail, não é o próprio", () => {
    expect(isOwnEmail("outra@exemplo.org", "pessoa@exemplo.org")).toBe(false);
    expect(isOwnEmail("pessoa@exemplo.org", null)).toBe(false);
  });
});
