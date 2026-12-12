import { describe, expect, it } from "vitest";
import { withoutReadParam } from "./read-param";

describe("withoutReadParam (#307)", () => {
  it("tira só o `lida`, mantendo os outros parâmetros e a âncora", () => {
    expect(withoutReadParam("https://app.exemplo.org/inicio?lida=1#novidades")).toBe("/inicio#novidades");
    expect(withoutReadParam("https://app.exemplo.org/inicio?salvo=1&lida=erro#novidades")).toBe("/inicio?salvo=1#novidades");
  });

  it("sem `lida`, nada a fazer", () => {
    expect(withoutReadParam("https://app.exemplo.org/inicio?salvo=1")).toBeNull();
  });
});
