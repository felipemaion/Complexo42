// A consulta periódica é um GET à parte, e não uma ação do servidor: as ações andam em fila, e uma consulta em curso
// seguraria o Enviar.
import { beforeEach, describe, expect, it, vi } from "vitest";

const CONVERSATION = "11111111-2222-4333-8444-555555555555";
const PULSE = { version: "m1:00", incoming: "" };
let enabled = true;
const readConversationPulse = vi.fn(async () => PULSE);
const readInboxPulse = vi.fn(async () => PULSE);
const countUnreadMessages = vi.fn(async () => 3);
const countPendingContactRequests = vi.fn(async () => 2);
const countPendingApprovals = vi.fn(async () => 1);

vi.mock("@config/instance", () => ({ instance: { messages: { get enabled() { return enabled; } } } }));
vi.mock("@/modules/messages/server/messages", () => ({ readConversationPulse, readInboxPulse, countUnreadMessages }));
vi.mock("@/modules/profiles/server/contact-requests", () => ({ countPendingContactRequests }));
vi.mock("@/modules/activities/server/approvals", () => ({ countPendingApprovals }));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u" }, client: {} }) }));

const { GET } = await import("./route");
const get = (de: string) => GET(new Request(`http://app.test/mensagens/pulso?de=${de}`));

beforeEach(() => {
  enabled = true;
  vi.clearAllMocks();
});

describe("GET /mensagens/pulso", () => {
  it("contador, caixa e conversa, sem cache", async () => {
    const count = await get("contador");
    expect(await count.json()).toEqual({ count: 3, contact: 2, deliveries: 1 }); // #591 e #637 vêm na mesma consulta
    expect(count.headers.get("cache-control")).toBe("private, no-store");
    expect(await (await get("caixa")).json()).toEqual({ pulse: PULSE });
    expect(await (await get(CONVERSATION)).json()).toEqual({ pulse: PULSE });
    expect(readConversationPulse).toHaveBeenCalledWith({}, "u", CONVERSATION);
  });
  it("o que não é nenhum dos três é 404; desligadas, também", async () => {
    expect((await get("x'--")).status).toBe(404);
    enabled = false;
    expect((await get("contador")).status).toBe(404);
    expect(countUnreadMessages).not.toHaveBeenCalled();
  });
});
