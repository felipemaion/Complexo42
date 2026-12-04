// Server actions das medalhas (#35): cada uma chama só a função certa com o cliente da sessão; entrada inválida (a
// justificativa é obrigatória) volta com erro sem chamar o banco; a recusa volta com o motivo curto.
import { beforeEach, describe, expect, it, vi } from "vitest";

const UNIT = "11111111-1111-4111-8111-111111111111";
const BADGE = "22222222-2222-4222-8222-222222222222";
const PERSON = "33333333-3333-4333-8333-333333333333";
const AWARD = "44444444-4444-4444-8444-444444444444";
const houseClient = {};
let signedIn = true;

type Outcome = { ok: true; id?: string } | { ok: false; error: string };
const createBadge = vi.fn(async (): Promise<Outcome> => ({ ok: true, id: BADGE }));
const grantBadge = vi.fn(async (): Promise<Outcome> => ({ ok: true }));
const revokeBadge = vi.fn(async (): Promise<Outcome> => ({ ok: true }));
const logged: unknown[] = [];

vi.mock("@/modules/badges", async () => {
  const { parseBadgeForm, parseReason } = await import("@/modules/badges/domain/badge-form");
  return { parseBadgeForm, parseReason, createBadge, grantBadge, revokeBadge };
});
vi.mock("@/modules/teams", async () => ({ isUuid: (await import("@/modules/teams/domain/team-form")).isUuid }));
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => (signedIn ? houseClient : null) }));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u" }, client: {} }) }));
vi.mock("@/server/auth/routes", () => ({ HOME_PATH: "/inicio" }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/server/log", () => ({ log: { info: () => {}, warn: (...a: unknown[]) => logged.push(a), error: () => {} } }));

const { createBadgeAction, grantBadgeAction, revokeBadgeAction } = await import("./actions");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  return data;
}
const newBadge = { unidade: UNIT, nome: " Mutirão ", descricao: "Ajudou", icone: "estrela" };
const grant = { pessoa: PERSON, medalha: BADGE, justificativa: " Organizou o mutirão " };
const revoke = { medalha: BADGE, concessao: AWARD, motivo: "Engano" };

beforeEach(() => {
  signedIn = true;
  logged.length = 0;
  for (const fn of [createBadge, grantBadge, revokeBadge]) fn.mockClear();
});

describe("createBadgeAction", () => {
  it("cria e abre a medalha nova", async () => {
    await expect(createBadgeAction(form(newBadge))).rejects.toThrow(`REDIRECT:/coordenacao/medalhas/${BADGE}?ok=criada`);
    expect(createBadge).toHaveBeenCalledWith(houseClient, { unitId: UNIT, name: "Mutirão", description: "Ajudou", icon: "estrela" });
  });

  it.each([{ ...newBadge, nome: "A" }, { ...newBadge, unidade: "x" }, { ...newBadge, icone: "x" }])("entrada inválida volta com erro, sem o banco", async (fields) => {
    await expect(createBadgeAction(form(fields))).rejects.toThrow("REDIRECT:/coordenacao/medalhas?erro=invalid");
    expect(createBadge).not.toHaveBeenCalled();
  });

  it("nome repetido volta como repetido; o log leva só o código", async () => {
    createBadge.mockResolvedValueOnce({ ok: false, error: "duplicate" });
    await expect(createBadgeAction(form(newBadge))).rejects.toThrow("REDIRECT:/coordenacao/medalhas?erro=duplicate");
    expect(JSON.stringify(logged)).not.toContain("Mutirão");
  });

  it("sem cliente de sessão volta para a página inicial", async () => {
    signedIn = false;
    await expect(createBadgeAction(form(newBadge))).rejects.toThrow("REDIRECT:/inicio");
    expect(createBadge).not.toHaveBeenCalled();
  });
});

describe("grantBadgeAction (no perfil da pessoa)", () => {
  it("concede e volta ao perfil", async () => {
    await expect(grantBadgeAction(form(grant))).rejects.toThrow(`REDIRECT:/pessoas/${PERSON}?medalha=ok`);
    expect(grantBadge).toHaveBeenCalledWith(houseClient, { badgeId: BADGE, profileId: PERSON, reason: "Organizou o mutirão" });
  });

  it("sem justificativa não concede", async () => {
    await expect(grantBadgeAction(form({ ...grant, justificativa: "  " }))).rejects.toThrow(`REDIRECT:/pessoas/${PERSON}?medalha=reason`);
    expect(grantBadge).not.toHaveBeenCalled();
  });

  it("pessoa torta não monta caminho; medalha torta volta ao perfil", async () => {
    await expect(grantBadgeAction(form({ ...grant, pessoa: "../x" }))).rejects.toThrow("REDIRECT:/coordenacao/medalhas?erro=invalid");
    await expect(grantBadgeAction(form({ ...grant, medalha: "x" }))).rejects.toThrow(`REDIRECT:/pessoas/${PERSON}?medalha=invalid`);
    expect(grantBadge).not.toHaveBeenCalled();
  });

  it.each(["forbidden", "invalid", "duplicate", "failed"])("recusa do banco (%s) volta ao perfil com o motivo, sem a justificativa no log", async (error) => {
    grantBadge.mockResolvedValueOnce({ ok: false, error });
    await expect(grantBadgeAction(form(grant))).rejects.toThrow(`REDIRECT:/pessoas/${PERSON}?medalha=${error}`);
    expect(JSON.stringify(logged)).not.toContain("Organizou");
  });
});

describe("revokeBadgeAction", () => {
  it("revoga com o motivo e volta à medalha", async () => {
    await expect(revokeBadgeAction(form(revoke))).rejects.toThrow(`REDIRECT:/coordenacao/medalhas/${BADGE}?ok=revogada`);
    expect(revokeBadge).toHaveBeenCalledWith(houseClient, { awardId: AWARD, reason: "Engano" });
  });

  it("sem motivo, ou com id torto, não revoga", async () => {
    await expect(revokeBadgeAction(form({ ...revoke, motivo: "" }))).rejects.toThrow(`REDIRECT:/coordenacao/medalhas/${BADGE}?erro=reason`);
    await expect(revokeBadgeAction(form({ ...revoke, concessao: "x" }))).rejects.toThrow(`REDIRECT:/coordenacao/medalhas/${BADGE}?erro=invalid`);
    await expect(revokeBadgeAction(form({ ...revoke, medalha: "x" }))).rejects.toThrow("REDIRECT:/coordenacao/medalhas?erro=invalid");
    expect(revokeBadge).not.toHaveBeenCalled();
  });

  it("recusa do banco volta com o motivo curto", async () => {
    revokeBadge.mockResolvedValueOnce({ ok: false, error: "forbidden" });
    await expect(revokeBadgeAction(form(revoke))).rejects.toThrow(`REDIRECT:/coordenacao/medalhas/${BADGE}?erro=forbidden`);
  });
});
