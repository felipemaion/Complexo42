import { describe, expect, it, vi } from "vitest";
import { readAttendanceList, readMyAttendance, saveAttendance } from "./attendance";

const course = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const ana = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const bia = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";
const client = (data: unknown = null, error: { code: string } | null = null) => {
  const rpc = vi.fn().mockResolvedValue({ data, error });
  return { client: { rpc } as never, rpc };
};
const decrypt = async (value: string) => {
  if (value === "enc:quebrado") throw new Error("decrypt_failed");
  return value.slice(4);
};
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

describe("presença no curso presencial (#741)", () => {
  it("a lista vem com nomes decifrados, em ordem alfabética, e o ilegível no fim", async () => {
    const { client: db } = client([
      { profile_id: bia, name_enc: "enc:Bia", present: null },
      { profile_id: course, name_enc: "enc:quebrado", present: null },
      { profile_id: ana, name_enc: "enc:Ana", present: true },
    ]);
    expect(await readAttendanceList(db, course, decrypt)).toEqual([
      { id: ana, name: "Ana", present: true },
      { id: bia, name: "Bia", present: null },
      { id: course, name: null, present: null },
    ]);
  });

  it("sem permissão ou com id inválido, nulo", async () => {
    expect(await readAttendanceList(client(null, { code: "42501" }).client, course, decrypt)).toBeNull();
    const db = client([]);
    expect(await readAttendanceList(db.client, "x", decrypt)).toBeNull();
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("grava presente, falta e sem marca, ignorando outros campos", async () => {
    const db = client();
    const sent = form({ curso: course, [`presenca_${ana}`]: "sim", [`presenca_${bia}`]: "nao", [`presenca_${course}`]: "", outro: "x" });
    expect(await saveAttendance(db.client, sent)).toEqual({ ok: true });
    expect(db.rpc).toHaveBeenCalledWith("set_course_attendance", { p_activity: course, p_marks: { [ana]: true, [bia]: false, [course]: null } });
  });

  it.each([
    [{ curso: "x", [`presenca_${ana}`]: "sim" }],
    [{ curso: course, presenca_x: "sim" }],
    [{ curso: course, [`presenca_${ana}`]: "talvez" }],
    [{ curso: course }],
  ])("entrada inválida %j não chega ao banco", async (fields) => {
    const db = client();
    expect(await saveAttendance(db.client, form(fields as Record<string, string>))).toEqual({ ok: false, error: "invalid" });
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("recusa do banco", async () => {
    const sent = form({ curso: course, [`presenca_${ana}`]: "sim" });
    expect(await saveAttendance(client(null, { code: "42501" }).client, sent)).toEqual({ ok: false, error: "forbidden" });
    expect(await saveAttendance(client(null, { code: "XX000" }).client, sent)).toEqual({ ok: false, error: "failed" });
  });

  it("a própria presença, por curso; na falha, vazio", async () => {
    const mine = await readMyAttendance(client([{ activity_id: course, present: false }]).client);
    expect(mine.get(course)).toBe(false);
    expect((await readMyAttendance(client(null, { code: "XX000" }).client)).size).toBe(0);
  });
});
