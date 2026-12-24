// Serviço da lista de autorizados (#26): o e-mail vem da sessão (confirmado), vira HMAC antes
// de sair do servidor, o banco recebe só HMACs e as respostas dele são validadas. O banco
// (permissões, auditoria) é testado em supabase/tests/access_allowlist.test.sql.
import { afterEach, describe, expect, it, vi } from "vitest";
import { emailBlindIndexWith } from "@/server/crypto/field";
import { importKeyring } from "@/server/crypto/keys";
import { log } from "@/server/log";
import { addAllowlistEmail, decideAccess, importAllowlist, listWaitlist, isWaitingForRegistration, resolveAccessAfterSignIn, setMemberBlock } from "./access";
import { AccessError, type AccessClient, type SessionUser } from "../types";

const key = () => crypto.getRandomValues(new Uint8Array(32));
const keyring = importKeyring({ fieldKeys: new Map([[1, key()]]), currentVersion: 1, blindIndexKey: key() });
const blindIndex = async (email: string) => emailBlindIndexWith(await keyring, email);

const confirmed: SessionUser = { email: " Maria@Exemplo.org", email_confirmed_at: "2026-11-19T10:00:00Z" };

type Call = { fn: string; args: Record<string, unknown> };
function fakeClient(
  answer: unknown,
  opts: { user?: SessionUser | null; authError?: unknown; dbError?: unknown } = {},
): { client: AccessClient; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    client: {
      auth: {
        getUser: async () => ({
          data: { user: opts.user === undefined ? confirmed : opts.user },
          error: opts.authError ?? null,
        }),
      },
      rpc: async (fn, args) => {
        calls.push({ fn, args });
        return opts.dbError ? { data: null, error: opts.dbError } : { data: answer, error: null };
      },
    },
  };
}

afterEach(() => vi.restoreAllMocks());

describe("isWaitingForRegistration (#701)", () => {
  it("pergunta ao banco só sobre quem está logado, sem mandar nada", async () => {
    const { client, calls } = fakeClient(true);
    expect(await isWaitingForRegistration(client)).toBe(true);
    expect(calls).toEqual([{ fn: "waiting_for_registration", args: {} }]);
    expect(await isWaitingForRegistration(fakeClient(false).client)).toBe(false);
  });

  it("falha do banco vira AccessError, sem o texto dele", async () => {
    await expect(isWaitingForRegistration(fakeClient(null, { dbError: { code: "XX000", message: "x" } }).client)).rejects.toMatchObject({ code: "db_error" });
  });
});

describe("resolveAccessAfterSignIn", () => {
  it("usa o e-mail da sessão e envia só o HMAC dele (domínio em:, normalizado)", async () => {
    const { client, calls } = fakeClient("active");
    expect(await resolveAccessAfterSignIn(client, blindIndex)).toBe("active");
    expect(calls).toEqual([{ fn: "resolve_access", args: { p_email_hmac: await blindIndex("maria@exemplo.org") } }]);
    expect(JSON.stringify(calls)).not.toMatch(/maria|@/i);
    expect(calls[0]?.args.p_email_hmac).toMatch(/^[0-9a-f]{64}$/);
  });

  it("devolve waitlisted e nulo (sem perfil) como o banco responder", async () => {
    expect(await resolveAccessAfterSignIn(fakeClient("waitlisted").client, blindIndex)).toBe("waitlisted");
    expect(await resolveAccessAfterSignIn(fakeClient(null).client, blindIndex)).toBeNull();
  });

  it("e-mail não confirmado: recusa sem chamar o banco", async () => {
    for (const user of [
      { email: "maria@exemplo.org", email_confirmed_at: null },
      { email: "maria@exemplo.org" },
      { email: null, email_confirmed_at: "2026-11-19T10:00:00Z" },
    ]) {
      const { client, calls } = fakeClient("active", { user });
      await expect(resolveAccessAfterSignIn(client, blindIndex)).rejects.toMatchObject({ code: "email_not_confirmed" });
      expect(calls).toEqual([]);
    }
  });

  it("sem sessão (ou sessão inválida no Auth): recusa sem chamar o banco", async () => {
    for (const opts of [{ user: null }, { authError: new Error("JWT expired") }]) {
      const { client, calls } = fakeClient("active", opts);
      const error = await resolveAccessAfterSignIn(client, blindIndex).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AccessError);
      expect(error).toMatchObject({ code: "no_session" });
      expect(calls).toEqual([]);
    }
  });

  it("recusa resposta inesperada do banco e não repassa o texto do erro do banco", async () => {
    await expect(resolveAccessAfterSignIn(fakeClient("admin").client, blindIndex)).rejects.toThrow();
    const failing = fakeClient(null, { dbError: { message: "detalhe interno maria@exemplo.org" } }).client;
    const error = (await resolveAccessAfterSignIn(failing, blindIndex).catch((e: unknown) => e)) as AccessError;
    expect(error.code).toBe("db_error");
    expect(error.message).not.toMatch(/maria|interno/);
  });
});

describe("importAllowlist", () => {
  it("envia só HMACs distintos, nunca os e-mails nem as outras colunas", async () => {
    const { client, calls } = fakeClient({ received: 2, promoted: 1 });
    const log = vi.spyOn(console, "log");
    const csv = "Nome,Email\nMaria Silva,Maria@Exemplo.org\nJoão,joao@exemplo.org\nMaria,maria@exemplo.org\nZé,ze@\n";
    const result = await importAllowlist(client, csv, "academy", blindIndex);

    expect(result).toEqual({ received: 2, promoted: 1, invalidLines: [5] });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.fn).toBe("import_allowlist");
    expect(calls[0]?.args.p_source).toBe("academy");
    expect(calls[0]?.args.p_email_hmacs).toEqual([
      await blindIndex("maria@exemplo.org"),
      await blindIndex("joao@exemplo.org"),
    ]);
    expect(JSON.stringify(calls)).not.toMatch(/maria|joao|silva|@/i);
    expect(log).not.toHaveBeenCalled();
  });

  it("origem inválida e arquivo vazio não chegam ao banco", async () => {
    const { client, calls } = fakeClient(1);
    // @ts-expect-error origem fora do enum, como viria de um formulário adulterado
    await expect(importAllowlist(client, "a@x.org", "planilha", blindIndex)).rejects.toThrow();
    await expect(importAllowlist(client, "email\n", "manual", blindIndex)).rejects.toMatchObject({ code: "empty" });
    expect(calls).toEqual([]);
  });

  it("recusa resposta do banco fora do formato {received, promoted}", async () => {
    await expect(importAllowlist(fakeClient(2).client, "a@x.org", "manual", blindIndex)).rejects.toThrow();
  });

  it("propaga a recusa do banco (quem não é gestor) como forbidden; outro erro como db_error", async () => {
    const { client } = fakeClient(null, { dbError: { code: "42501", message: "detalhe a@x.org" } });
    const error = (await importAllowlist(client, "a@x.org", "manual", blindIndex).catch((e: unknown) => e)) as AccessError;
    expect(error).toMatchObject({ code: "forbidden" });
    expect(error.message).not.toMatch(/a@x\.org|detalhe/);
    const other = fakeClient(null, { dbError: { code: "22023" } }).client;
    await expect(importAllowlist(other, "a@x.org", "manual", blindIndex)).rejects.toMatchObject({ code: "db_error" });
  });
});

describe("fila de espera", () => {
  const row = (n: number) => ({
    profile_id: `00000000-0000-0000-0000-0000000000c${n}`,
    display_name_enc: "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB",
    municipality_code: 3550308,
    state_code: "SP",
    created_at: `2026-11-19T12:00:0${n}+00:00`,
  });

  it("lista uma página com o nome decifrado no contexto profiles.display_name_enc", async () => {
    const decrypt = vi.fn(async () => "Maria");
    const { client, calls } = fakeClient([row(1)]);
    expect(await listWaitlist(client, {}, decrypt)).toEqual({
      entries: [
        { profileId: row(1).profile_id, displayName: "Maria", municipalityCode: 3550308, stateCode: "SP", createdAt: row(1).created_at },
      ],
      nextCursor: null,
    });
    expect(calls).toEqual([
      { fn: "list_waitlist", args: { p_limit: 50, p_after_created_at: null, p_after_id: null } },
    ]);
    expect(decrypt).toHaveBeenCalledWith(row(1).display_name_enc, {
      table: "profiles",
      column: "display_name_enc",
      rowId: row(1).profile_id,
    });
  });

  it("pessoa de perfil incompleto (ADR 0017: bloqueada e desbloqueada volta à espera sem nome, município nem UF): a fila a mostra, sem derrubar a página", async () => {
    const decrypt = vi.fn(async () => "Maria");
    const incomplete = { ...row(2), display_name_enc: null, municipality_code: null, state_code: null };
    const page = await listWaitlist(fakeClient([row(1), incomplete]).client, {}, decrypt);
    expect(page.entries).toEqual([
      { profileId: row(1).profile_id, displayName: "Maria", municipalityCode: 3550308, stateCode: "SP", createdAt: row(1).created_at },
      { profileId: incomplete.profile_id, displayName: null, municipalityCode: null, stateCode: null, createdAt: incomplete.created_at },
    ]);
    expect(decrypt).toHaveBeenCalledTimes(1);
  });

  it("nome que não decifra vem como null, não derruba a página e vai para o log só com código e id", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => {});
    let n = 0;
    const decrypt = vi.fn(async () => {
      if (n++ === 0) throw Object.assign(new Error("Falha ao decifrar Maria v1.AAAA"), { code: "decrypt_failed" });
      return "Maria";
    });
    const page = await listWaitlist(fakeClient([row(1), row(2)]).client, {}, decrypt);
    expect(page.entries.map((entry) => entry.displayName)).toEqual([null, "Maria"]);
    expect(warn.mock.calls).toEqual([["waitlist_name_decrypt_failed", { profile_id: row(1).profile_id, reason: "decrypt_failed" }]]);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/Maria|v1\.|AAAA/);
  });

  it("página cheia devolve o cursor do último item, que vai na chamada seguinte", async () => {
    const decrypt = async () => "x";
    const first = await listWaitlist(fakeClient([row(1), row(2)]).client, { limit: 2 }, decrypt);
    expect(first.nextCursor).toEqual({ createdAt: row(2).created_at, profileId: row(2).profile_id });

    const { client, calls } = fakeClient([row(3)]);
    const second = await listWaitlist(client, { limit: 2, after: first.nextCursor! }, decrypt);
    expect(calls[0]?.args).toEqual({ p_limit: 2, p_after_created_at: row(2).created_at, p_after_id: row(2).profile_id });
    expect(second.nextCursor).toBeNull();
  });

  it("recusa limite fora de 1..200 e cursor inválido sem chamar o banco", async () => {
    const { client, calls } = fakeClient([]);
    await expect(listWaitlist(client, { limit: 0 })).rejects.toThrow();
    await expect(listWaitlist(client, { limit: 201 })).rejects.toThrow();
    await expect(listWaitlist(client, { after: { createdAt: "x", profileId: "1 or 1=1" } })).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it("aprova ou bloqueia com id e decisão validados", async () => {
    const { client, calls } = fakeClient("blocked");
    expect(await decideAccess(client, row(1).profile_id, "blocked")).toBe("blocked");
    expect(calls).toEqual([{ fn: "decide_access", args: { p_profile: row(1).profile_id, p_decision: "blocked" } }]);
  });

  it("recusa id que não é uuid e decisão fora de active/blocked sem chamar o banco", async () => {
    const { client, calls } = fakeClient("active");
    await expect(decideAccess(client, "1 or 1=1", "active")).rejects.toThrow();
    // @ts-expect-error decisão fora do enum
    await expect(decideAccess(client, row(1).profile_id, "pending")).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});

describe("setMemberBlock", () => {
  it("bloquear chama block_member com o e-mail normalizado e o motivo", async () => {
    const { client, calls } = fakeClient(null);
    await setMemberBlock(client, { email: "pessoa@exemplo.org", action: "block", reason: "conduct" });
    expect(calls).toEqual([{ fn: "block_member", args: { p_email: "pessoa@exemplo.org", p_reason: "conduct" } }]);
  });

  it("desbloquear chama unblock_member só com o e-mail", async () => {
    const { client, calls } = fakeClient(null);
    await setMemberBlock(client, { email: "pessoa@exemplo.org", action: "unblock", reason: null });
    expect(calls).toEqual([{ fn: "unblock_member", args: { p_email: "pessoa@exemplo.org" } }]);
  });

  it("recusa do banco (sem papel de gestor) vira forbidden", async () => {
    const { client } = fakeClient(null, { dbError: { code: "42501" } });
    await expect(setMemberBlock(client, { email: "pessoa@exemplo.org", action: "block", reason: null })).rejects.toEqual(
      new AccessError("forbidden"),
    );
  });

  it("limite de tentativas do banco (54000) vira rate_limited", async () => {
    const { client } = fakeClient(null, { dbError: { code: "54000" } });
    await expect(setMemberBlock(client, { email: "pessoa@exemplo.org", action: "unblock", reason: null })).rejects.toEqual(
      new AccessError("rate_limited"),
    );
  });

  it("e-mail não normalizado ou motivo fora da lista não chegam ao banco", async () => {
    const { client, calls } = fakeClient(null);
    await expect(setMemberBlock(client, { email: "Pessoa@Exemplo.org", action: "block", reason: null })).rejects.toThrow();
    // @ts-expect-error motivo fora da lista fechada
    await expect(setMemberBlock(client, { email: "pessoa@exemplo.org", action: "block", reason: "texto livre" })).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});

describe("addAllowlistEmail (autorizar um e-mail à mão)", () => {
  it("é o mesmo RPC do import: 1 HMAC, origem manual e motivo manual; nunca o e-mail", async () => {
    const { client, calls } = fakeClient({ received: 1, promoted: 0, added: 1 });
    const result = await addAllowlistEmail(client, "  Maria@Exemplo.org ", blindIndex);
    expect(result).toEqual({ added: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.fn).toBe("import_allowlist");
    expect(calls[0]?.args).toEqual({ p_email_hmacs: [await blindIndex("maria@exemplo.org")], p_source: "manual", p_reason: "manual" });
    expect(JSON.stringify(calls)).not.toMatch(/maria|@/i);
  });

  it("e-mail que já estava na lista: added = false (resposta neutra, sem dizer nada da conta)", async () => {
    const { client } = fakeClient({ received: 1, promoted: 1, added: 0 });
    expect(await addAllowlistEmail(client, "a@x.org", blindIndex)).toEqual({ added: false });
  });

  it("e-mail inválido não chega ao banco", async () => {
    const { client, calls } = fakeClient({ received: 1, promoted: 0, added: 1 });
    for (const bad of ["", "   ", "sem-arroba", "a@", "@x.org", "a b@x.org", `${"a".repeat(250)}@x.org`]) {
      await expect(addAllowlistEmail(client, bad, blindIndex), bad).rejects.toMatchObject({ code: "invalid_email" });
    }
    expect(calls).toEqual([]);
  });

  it("quem não é gestor: forbidden; resposta fora do formato é recusada", async () => {
    const forbidden = fakeClient(null, { dbError: { code: "42501", message: "a@x.org" } });
    await expect(addAllowlistEmail(forbidden.client, "a@x.org", blindIndex)).rejects.toMatchObject({ code: "forbidden" });
    await expect(addAllowlistEmail(fakeClient({ received: 1, promoted: 0 }).client, "a@x.org", blindIndex)).rejects.toThrow();
  });
});
