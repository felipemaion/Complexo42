import { describe, expect, it } from "vitest";
import type { HouseClient } from "@/modules/houses";
import { createBadge, grantBadge, readBadge, readGrantableBadges, readManagedBadges, readMyBadges, readProfileBadges, revokeBadge, saveAwardPrefs } from "./badges";

const ROOT = "11111111-1111-4111-8111-111111111111";
const STATE = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const BADGE = "44444444-4444-4444-8444-444444444444";
const FOREIGN = "55555555-5555-4555-8555-555555555555";
const AWARD = "66666666-6666-4666-8666-666666666666";
const P1 = "77777777-7777-4777-8777-777777777777";
const P2 = "88888888-8888-4888-8888-888888888888";
const ME = "99999999-9999-4999-8999-999999999999";

type HouseQuery = ReturnType<ReturnType<HouseClient["from"]>["select"]>;
type Reply = { data?: unknown; error?: unknown };
function fake(tables: Record<string, Reply> = {}, rpc: Reply = {}) {
  const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
  const reads: { table: string; columns: string; filters: unknown[][] }[] = [];
  const client: HouseClient = {
    rpc: async (fn, args) => (rpcCalls.push({ fn, args }), { data: rpc.data ?? null, error: rpc.error ?? null }),
    from: (table) => ({
      select: (columns) => {
        const filters: unknown[][] = [];
        reads.push({ table, columns, filters });
        const reply = { data: tables[table]?.data ?? null, error: tables[table]?.error ?? null };
        const query: HouseQuery = {
          eq: (...a) => (filters.push(["eq", ...a]), query),
          is: (...a) => (filters.push(["is", ...a]), query),
          not: (...a) => (filters.push(["not", ...a]), query),
          neq: (...a) => (filters.push(["neq", ...a]), query),
          in: (...a) => (filters.push(["in", ...a]), query),
          order: (...a) => (filters.push(["order", ...a]), query),
          limit: (...a) => (filters.push(["limit", ...a]), query),
          maybeSingle: async () => reply,
          // oxlint-disable-next-line unicorn/no-thenable
          then: (resolve, reject) => Promise.resolve(reply).then(resolve, reject),
        };
        return query;
      },
    }),
  };
  return { client, rpcCalls, reads };
}

const units = [
  { id: ROOT, name: "Nacional", path: "br" },
  { id: STATE, name: "São Paulo", path: "br.sp" },
  { id: OTHER, name: "Rio", path: "br.rj" },
];
const badgeRows = [
  { id: BADGE, scope_unit_id: STATE, name: "Mutirão", description: "Ajudou", icon: "estrela" },
  { id: FOREIGN, scope_unit_id: OTHER, name: "De fora", description: "", icon: "fogo" },
];
const managerOfState = { role_assignments: { data: [{ unit: { id: STATE, path: "br.sp" } }] }, units: { data: units }, badges: { data: badgeRows } };

const errorCases = [
  ["42501", "forbidden"],
  ["22023", "invalid"],
  ["23505", "duplicate"],
  ["XX000", "failed"],
] as const;

describe("createBadge, grantBadge e revokeBadge", () => {
  const badge = { unitId: STATE, name: "Mutirão", description: "", icon: "estrela" };

  it("chamam só a função do banco certa", async () => {
    const f = fake({}, { data: BADGE });
    expect(await createBadge(f.client, badge)).toEqual({ ok: true, id: BADGE });
    expect(await grantBadge(f.client, { badgeId: BADGE, profileId: P1, reason: "Organizou" })).toEqual({ ok: true });
    expect(await revokeBadge(f.client, { awardId: AWARD, reason: "Engano" })).toEqual({ ok: true });
    expect(f.rpcCalls).toEqual([
      { fn: "create_badge", args: { p_unit: STATE, p_name: "Mutirão", p_description: "", p_icon: "estrela" } },
      { fn: "grant_badge", args: { p_badge: BADGE, p_profile: P1, p_reason: "Organizou" } },
      { fn: "revoke_badge", args: { p_award: AWARD, p_reason: "Engano" } },
    ]);
  });

  it("entrada inválida (sem justificativa, id torto, ícone estranho) nem chega ao banco", async () => {
    const f = fake();
    expect(await createBadge(f.client, { ...badge, icon: "x" })).toEqual({ ok: false, error: "invalid" });
    expect(await grantBadge(f.client, { badgeId: BADGE, profileId: P1, reason: "" })).toEqual({ ok: false, error: "invalid" });
    expect(await grantBadge(f.client, { badgeId: "x", profileId: P1, reason: "Organizou" })).toEqual({ ok: false, error: "invalid" });
    expect(await revokeBadge(f.client, { awardId: AWARD, reason: "<x>" })).toEqual({ ok: false, error: "invalid" });
    expect(f.rpcCalls).toEqual([]);
  });

  it.each(errorCases)("erro %s do banco vira %s, sem a mensagem", async (code, error) => {
    const f = fake({}, { error: { code, message: "segredo do banco" } });
    expect(await createBadge(f.client, badge)).toEqual({ ok: false, error });
    expect(await grantBadge(f.client, { badgeId: BADGE, profileId: P1, reason: "Organizou" })).toEqual({ ok: false, error });
    expect(await revokeBadge(f.client, { awardId: AWARD, reason: "Engano" })).toEqual({ ok: false, error });
  });

  it("criação sem id na resposta é falha", async () => {
    expect(await createBadge(fake({}, { data: 1 }).client, badge)).toEqual({ ok: false, error: "failed" });
  });
});

describe("readManagedBadges", () => {
  it("só as unidades e medalhas do escopo de monitor ou gestor", async () => {
    const f = fake(managerOfState);
    expect(await readManagedBadges(f.client, ME)).toEqual({
      units: [{ id: STATE, name: "São Paulo" }],
      badges: [{ id: BADGE, name: "Mutirão", description: "Ajudou", icon: "estrela", unitName: "São Paulo" }],
    });
    expect(f.reads[0]?.filters).toContainEqual(["in", "role", ["monitor", "manager"]]);
    expect(f.reads[0]?.filters).toContainEqual(["eq", "profile_id", ME]);
    expect(f.reads[0]?.filters).toContainEqual(["is", "revoked_at", null]);
  });

  it("sem papel, ou com falha de leitura, não mostra nada", async () => {
    const none = { units: [], badges: [] };
    expect(await readManagedBadges(fake({ ...managerOfState, role_assignments: { data: [] } }).client, ME)).toEqual(none);
    expect(await readManagedBadges(fake({ ...managerOfState, units: { error: { code: "x" } } }).client, ME)).toEqual(none);
    expect(await readManagedBadges(fake({ ...managerOfState, badges: { error: { code: "x" } } }).client, ME)).toEqual(none);
  });
});

describe("readBadge", () => {
  const awards = [
    { id: AWARD, profile_id: P1, seq: 2, awarded_at: "2026-12-02T10:00:00Z", reason: "Organizou", revoked_at: null, revoked_reason: null },
    { id: OTHER, profile_id: P2, seq: 1, awarded_at: "2026-12-01T10:00:00Z", reason: "Ajudou", revoked_at: "2026-12-03T10:00:00Z", revoked_reason: "Engano" },
  ];
  const tables = { ...managerOfState, profile_badges: { data: awards } };
  const names = { data: [{ id: P1, display_name_enc: "enc:Ana" }] };
  const decrypt = async (value: string) => value.replace("enc:", "");

  it("traz quem recebeu, com o nome decifrado, e as revogadas", async () => {
    const f = fake(tables, names);
    const detail = await readBadge(f.client, ME, BADGE, decrypt);
    // Os nomes vão no corpo da função `profile_names`: com `.in()` a lista de ids iria na URL (limite do proxy).
    expect(f.rpcCalls).toEqual([{ fn: "profile_names", args: { p_ids: [P1, P2] } }]);
    expect(f.reads.map((r) => r.table)).not.toContain("profiles");
    expect(detail?.name).toBe("Mutirão");
    expect(detail?.awards).toEqual([
      { id: AWARD, profileId: P1, name: "Ana", seq: 2, awardedAt: "2026-12-02T10:00:00Z", reason: "Organizou", revokedAt: null, revokedReason: null },
      { id: OTHER, profileId: P2, name: null, seq: 1, awardedAt: "2026-12-01T10:00:00Z", reason: "Ajudou", revokedAt: "2026-12-03T10:00:00Z", revokedReason: "Engano" },
    ]);
  });

  it("medalha de fora do escopo, id torto ou falha na leitura: nulo", async () => {
    expect(await readBadge(fake(tables, names).client, ME, FOREIGN, decrypt)).toBeNull();
    expect(await readBadge(fake(tables, names).client, ME, "x", decrypt)).toBeNull();
    expect(await readBadge(fake(tables, { error: { code: "x" } }).client, ME, BADGE, decrypt)).toBeNull();
    expect(await readBadge(fake({ ...tables, profile_badges: { error: { code: "x" } } }, names).client, ME, BADGE, decrypt)).toBeNull();
  });
});

describe("readGrantableBadges", () => {
  it("as medalhas do escopo que a pessoa ainda não tem", async () => {
    const tables = { ...managerOfState, profile_badges: { data: [] } };
    expect((await readGrantableBadges(fake(tables).client, ME, P1)).map((b) => b.id)).toEqual([BADGE]);
    const f = fake({ ...managerOfState, profile_badges: { data: [{ badge_id: BADGE }] } });
    expect(await readGrantableBadges(f.client, ME, P1)).toEqual([]);
    const read = f.reads.find((r) => r.table === "profile_badges");
    expect(read?.filters).toContainEqual(["eq", "profile_id", P1]);
    expect(read?.filters).toContainEqual(["is", "revoked_at", null]);
  });

  it("para si mesmo, sem papel ou com falha: nenhuma", async () => {
    expect(await readGrantableBadges(fake({ ...managerOfState, profile_badges: { data: [] } }).client, ME, ME)).toEqual([]);
    expect(await readGrantableBadges(fake({ ...managerOfState, profile_badges: { error: { code: "x" } } }).client, ME, P1)).toEqual([]);
    expect(await readGrantableBadges(fake({ role_assignments: { data: [] } }).client, ME, P1)).toEqual([]);
  });
});

describe("medalhas no perfil (#37)", () => {
  const row = { award_id: AWARD, name: "Mutirão", description: "Ajudou", icon: "estrela", unit_name: "São Paulo", seq: 2, awarded_at: "2026-12-02T10:00:00+00:00", reason: "Organizou" };
  const medal = { awardId: AWARD, name: "Mutirão", description: "Ajudou", icon: "estrela", unitName: "São Paulo", seq: 2, awardedAt: "2026-12-02T10:00:00+00:00", reason: "Organizou" };

  it("o perfil lê só por public_profile_badges; o dono, por my_badges, com a escolha", async () => {
    const f = fake({}, { data: [row] });
    expect(await readProfileBadges(f.client, P1)).toEqual([medal]);
    expect(f.rpcCalls).toEqual([{ fn: "public_profile_badges", args: { p_id: P1 } }]);
    expect(f.reads).toEqual([]);
    const mine = fake({}, { data: [{ ...row, shown: false }] });
    expect(await readMyBadges(mine.client)).toEqual([{ ...medal, shown: false }]);
    expect(mine.rpcCalls).toEqual([{ fn: "my_badges", args: {} }]);
  });

  it("falha ou resposta torta: nulo (a tela avisa, não diz que não há medalhas)", async () => {
    expect(await readProfileBadges(fake({}, { error: { code: "x" } }).client, P1)).toBeNull();
    expect(await readProfileBadges(fake({}, { data: [{ ...row, icon: "foguete" }] }).client, P1)).toBeNull();
    expect(await readProfileBadges(fake({}, { data: [row] }).client, "x")).toBeNull();
    expect(await readMyBadges(fake({}, { error: { code: "x" } }).client)).toBeNull();
  });

  it("grava o conjunto na ordem dada", async () => {
    const f = fake();
    expect(await saveAwardPrefs(f.client, [{ awardId: AWARD, shown: false }, { awardId: BADGE, shown: true }])).toEqual({ ok: true });
    expect(f.rpcCalls).toEqual([{ fn: "set_my_award_prefs", args: { p_awards: [AWARD, BADGE], p_shown: [false, true] } }]);
    expect(await saveAwardPrefs(fake({}, { error: { code: "42501" } }).client, [])).toEqual({ ok: false, error: "forbidden" });
  });
});
