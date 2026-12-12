// Server actions das equipes (#28, #29): cada uma chama só a função do banco certa com o cliente da sessão; entrada
// inválida volta com erro sem chamar o banco; recusa do banco volta com o motivo curto; sucesso volta com a mensagem.
import { beforeEach, describe, expect, it, vi } from "vitest";

const TEAM = "22222222-2222-4222-8222-222222222222";
const P1 = "33333333-3333-4333-8333-333333333333";
const P2 = "44444444-4444-4444-8444-444444444444";
const PARENT = "11111111-1111-4111-8111-111111111111";
const houseClient = { rpc: async () => ({ data: null, error: null }), from: () => ({}) };
let signedIn = true;

type Outcome = { ok: true; [key: string]: unknown } | { ok: false; error: string };
const createTeam = vi.fn(async (): Promise<Outcome> => ({ ok: true, id: TEAM }));
const addTeamMembers = vi.fn(async (): Promise<Outcome> => ({ ok: true, added: [P1], refused: [P2] }));
const removeTeamMember = vi.fn(async (): Promise<Outcome> => ({ ok: true, removed: true }));
const setTeamLead = vi.fn(async (): Promise<Outcome> => ({ ok: true }));
const setTeamSpokesperson = vi.fn(async (): Promise<Outcome> => ({ ok: true }));
const archiveTeam = vi.fn(async (): Promise<Outcome> => ({ ok: true }));

vi.mock("@/modules/teams", async () => {
  const { isUuid, parseProfileIds, parseTeamName } = await import("@/modules/teams/domain/team-form");
  return { isUuid, parseProfileIds, parseTeamName, createTeam, addTeamMembers, removeTeamMember, setTeamLead, setTeamSpokesperson, archiveTeam };
});
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => (signedIn ? houseClient : null) }));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u" }, client: {} }) }));
vi.mock("@/server/auth/routes", () => ({ HOME_PATH: "/inicio" }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/server/log", () => ({ log: { info: () => {}, warn: () => {}, error: () => {} } }));

const { addMembersAction, archiveTeamAction, createTeamAction, removeMemberAction, setLeadAction, setSpokespersonAction } = await import("./actions");

function form(fields: Record<string, string | string[]>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) for (const v of [value].flat()) data.append(key, v);
  return data;
}

beforeEach(() => {
  signedIn = true;
  for (const fn of [createTeam, addTeamMembers, removeTeamMember, setTeamLead, setTeamSpokesperson, archiveTeam]) fn.mockClear();
});

describe("createTeamAction", () => {
  it("cria com o cliente da sessão e abre a equipe nova", async () => {
    await expect(createTeamAction(form({ pai: PARENT, nome: "  Equipe Azul  " }))).rejects.toThrow(`REDIRECT:/coordenacao/equipes/${TEAM}?ok=criada`);
    expect(createTeam).toHaveBeenCalledWith(houseClient, { parentId: PARENT, name: "Equipe Azul" });
  });

  it("sem cliente de sessão volta para a página inicial, sem chamar o banco", async () => {
    signedIn = false;
    await expect(createTeamAction(form({ pai: PARENT, nome: "Equipe Azul" }))).rejects.toThrow("REDIRECT:/inicio");
    expect(createTeam).not.toHaveBeenCalled();
  });

  it("nome ou unidade inválidos voltam com erro, sem chamar o banco", async () => {
    await expect(createTeamAction(form({ pai: PARENT, nome: "A" }))).rejects.toThrow("REDIRECT:/coordenacao/equipes?erro=invalid");
    await expect(createTeamAction(form({ pai: "x", nome: "Equipe Azul" }))).rejects.toThrow("REDIRECT:/coordenacao/equipes?erro=invalid");
    expect(createTeam).not.toHaveBeenCalled();
  });

  it("recusa do banco volta com o motivo curto", async () => {
    createTeam.mockResolvedValueOnce({ ok: false, error: "forbidden" });
    await expect(createTeamAction(form({ pai: PARENT, nome: "Equipe Azul" }))).rejects.toThrow("REDIRECT:/coordenacao/equipes?erro=forbidden");
  });
});

describe("addMembersAction", () => {
  it("adiciona as pessoas marcadas e informa quantas entraram e quantas o banco recusou", async () => {
    await expect(addMembersAction(form({ equipe: TEAM, pessoa: [P1, P2] }))).rejects.toThrow(`REDIRECT:/coordenacao/equipes/${TEAM}?ok=adicionadas&n=1&r=1`);
    expect(addTeamMembers).toHaveBeenCalledWith(houseClient, { teamId: TEAM, profileIds: [P1, P2] });
  });

  it("ninguém marcado, ou equipe inválida: erro sem chamar o banco", async () => {
    await expect(addMembersAction(form({ equipe: TEAM }))).rejects.toThrow(`REDIRECT:/coordenacao/equipes/${TEAM}?erro=invalid`);
    await expect(addMembersAction(form({ equipe: "../x", pessoa: P1 }))).rejects.toThrow("REDIRECT:/coordenacao/equipes?erro=invalid");
    expect(addTeamMembers).not.toHaveBeenCalled();
  });

  it("quem não gerencia a equipe volta com forbidden", async () => {
    addTeamMembers.mockResolvedValueOnce({ ok: false, error: "forbidden" });
    await expect(addMembersAction(form({ equipe: TEAM, pessoa: P1 }))).rejects.toThrow(`REDIRECT:/coordenacao/equipes/${TEAM}?erro=forbidden`);
  });
});

describe("removeMemberAction", () => {
  it("tira a pessoa; se ela já não estava, avisa", async () => {
    await expect(removeMemberAction(form({ equipe: TEAM, pessoa: P1 }))).rejects.toThrow(`REDIRECT:/coordenacao/equipes/${TEAM}?ok=removida`);
    expect(removeTeamMember).toHaveBeenCalledWith(houseClient, { teamId: TEAM, profileId: P1 });
    removeTeamMember.mockResolvedValueOnce({ ok: true, removed: false });
    await expect(removeMemberAction(form({ equipe: TEAM, pessoa: P1 }))).rejects.toThrow("ok=nao-estava");
  });

  it("pessoa inválida: erro sem chamar o banco", async () => {
    await expect(removeMemberAction(form({ equipe: TEAM, pessoa: "x" }))).rejects.toThrow("erro=invalid");
    expect(removeTeamMember).not.toHaveBeenCalled();
  });
});

describe("setSpokespersonAction (#526)", () => {
  it("define o porta-voz; campo vazio tira", async () => {
    await expect(setSpokespersonAction(form({ equipe: TEAM, pessoa: P1 }))).rejects.toThrow("ok=porta-voz");
    expect(setTeamSpokesperson).toHaveBeenLastCalledWith(houseClient, { teamId: TEAM, profileId: P1 });
    await expect(setSpokespersonAction(form({ equipe: TEAM, pessoa: "" }))).rejects.toThrow("ok=sem-porta-voz");
    expect(setTeamSpokesperson).toHaveBeenLastCalledWith(houseClient, { teamId: TEAM, profileId: null });
  });

  it("pessoa de outra casa volta com wrong_house", async () => {
    setTeamSpokesperson.mockResolvedValueOnce({ ok: false, error: "wrong_house" });
    await expect(setSpokespersonAction(form({ equipe: TEAM, pessoa: P1 }))).rejects.toThrow("erro=wrong_house");
  });

  it("pessoa inválida: erro sem chamar o banco", async () => {
    await expect(setSpokespersonAction(form({ equipe: TEAM, pessoa: "x" }))).rejects.toThrow("erro=invalid");
    expect(setTeamSpokesperson).not.toHaveBeenCalled();
  });
});

describe("setLeadAction", () => {
  it("define o líder; campo vazio tira o líder", async () => {
    await expect(setLeadAction(form({ equipe: TEAM, pessoa: P1 }))).rejects.toThrow("ok=lider");
    expect(setTeamLead).toHaveBeenLastCalledWith(houseClient, { teamId: TEAM, profileId: P1 });
    await expect(setLeadAction(form({ equipe: TEAM, pessoa: "" }))).rejects.toThrow("ok=sem-lider");
    expect(setTeamLead).toHaveBeenLastCalledWith(houseClient, { teamId: TEAM, profileId: null });
  });

  it("pessoa fora da equipe volta com not_member", async () => {
    setTeamLead.mockResolvedValueOnce({ ok: false, error: "not_member" });
    await expect(setLeadAction(form({ equipe: TEAM, pessoa: P1 }))).rejects.toThrow("erro=not_member");
  });

  it("pessoa inválida: erro sem chamar o banco", async () => {
    await expect(setLeadAction(form({ equipe: TEAM, pessoa: "x" }))).rejects.toThrow("erro=invalid");
    expect(setTeamLead).not.toHaveBeenCalled();
  });
});

describe("archiveTeamAction", () => {
  it("arquiva e volta para a lista", async () => {
    await expect(archiveTeamAction(form({ equipe: TEAM }))).rejects.toThrow("REDIRECT:/coordenacao/equipes?ok=arquivada");
    expect(archiveTeam).toHaveBeenCalledWith(houseClient, { teamId: TEAM });
  });

  it("equipe com membros (recusa do banco) volta para a equipe com o erro", async () => {
    archiveTeam.mockResolvedValueOnce({ ok: false, error: "invalid" });
    await expect(archiveTeamAction(form({ equipe: TEAM }))).rejects.toThrow(`REDIRECT:/coordenacao/equipes/${TEAM}?erro=invalid`);
  });
});
