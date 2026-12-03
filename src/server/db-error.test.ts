import { describe, expect, it } from "vitest";
import { isTimeoutDigest } from "@/modules/ui/domain/error-digest";
import { errorReason, logDigest, withDbDigest } from "./db-error";
import { formatEntry } from "./log";

const digestOf = (error: Error) => (error as Error & { digest?: string }).digest;

describe("withDbDigest (#429)", () => {
  it("57014 ganha um digest de tempo esgotado, diferente a cada ocorrência, sem mudar a mensagem", () => {
    const a = withDbDigest(new Error("news_read_failed:57014"), { code: "57014", message: "canceling statement: select segredo" });
    const b = withDbDigest(new Error("news_read_failed:57014"), { code: "57014" });
    expect(a.message).toBe("news_read_failed:57014");
    expect(isTimeoutDigest(digestOf(a))).toBe(true);
    expect(digestOf(a)).toMatch(/^tempo-[0-9a-f]{8}$/);
    expect(digestOf(a)).not.toBe(digestOf(b));
  });
  it("outra falha fica sem digest nosso (o Next gera o dele)", () => {
    for (const source of [{ code: "42501" }, {}, null, "57014"]) expect(digestOf(withDbDigest(new Error("x"), source))).toBeUndefined();
  });
});

describe("logDigest", () => {
  it("o número do Next sobrevive à máscara de telefone do log, e continua achável pelo número", () => {
    const line = formatEntry("error", "request_failed", { digest: logDigest("1883652215") });
    expect(line).toContain("1883652215");
    expect(line).not.toContain("redacted");
  });
  it("o nosso passa como está; sem digest, 'none'", () => {
    expect(logDigest("tempo-4f19bffa")).toBe("tempo-4f19bffa");
    expect(logDigest(undefined)).toBe("none");
  });
});

describe("errorReason (o que vai para o log, R11)", () => {
  it("passa só códigos curtos", () => {
    expect(errorReason(new Error("news_read_failed:57014"))).toBe("news_read_failed:57014");
    expect(errorReason(new Error("role_grants_read_failed:grants:shape"))).toBe("role_grants_read_failed:grants:shape");
    expect(errorReason(new Error("PGRST301"))).toBe("PGRST301");
  });
  it("texto livre, SQL ou dado pessoal viram 'other'", () => {
    for (const word of ["joana", "JOANA", "joana_silva", "boom"]) expect(errorReason(new Error(word))).toBe("other");
    expect(errorReason(new Error('duplicate key value: (email)=(maria@exemplo.org)'))).toBe("other");
    expect(errorReason(new Error("Maria Aparecida"))).toBe("other");
    expect(errorReason("x")).toBe("other");
  });
});
