// Presença no curso presencial (#741). Quem marca, quem lê e quando é o banco que decide (R15); aqui se confere o formato
// e se decifram os nomes (R13).
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";
import { decryptField } from "@/server/crypto";

type Decrypt = (value: string, context: { table: string; column: string; rowId: string }) => Promise<string>;

export type AttendanceEntry = { id: string; name: string | null; present: boolean | null };
export type AttendanceResult = { ok: true } | { ok: false; error: "invalid" | "forbidden" | "failed" };

const listRows = z.array(z.object({ profile_id: z.string(), name_enc: z.string().nullable(), present: z.boolean().nullable() }));
const myRows = z.array(z.object({ activity_id: z.string(), present: z.boolean() }));
const marks = { sim: true, nao: false, "": null } as const;
const PREFIX = "presenca_";

/** A lista de quem conduz, por nome; nulo se não há presença para marcar aqui. */
export async function readAttendanceList(client: Pick<HouseClient, "rpc">, courseId: string, decrypt: Decrypt = decryptField): Promise<AttendanceEntry[] | null> {
  if (!z.guid().safeParse(courseId).success) return null;
  const { data, error } = await client.rpc("course_attendance_list", { p_activity: courseId });
  const rows = error ? null : listRows.safeParse(data);
  if (!rows?.success) return null;
  const entries = await Promise.all(
    rows.data.map(async (r) => ({
      id: r.profile_id,
      name: r.name_enc ? await decrypt(r.name_enc, { table: "profiles", column: "display_name_enc", rowId: r.profile_id }).catch(() => null) : null,
      present: r.present,
    })),
  );
  return entries.sort((a, b) => Number(a.name === null) - Number(b.name === null) || (a.name ?? "").localeCompare(b.name ?? "", "pt-BR"));
}

/** Os campos `presenca_<pessoa>` do formulário: "sim", "nao" ou vazio (sem marca). */
export async function saveAttendance(client: Pick<HouseClient, "rpc">, formData: FormData): Promise<AttendanceResult> {
  const invalid: AttendanceResult = { ok: false, error: "invalid" };
  const course = z.guid().safeParse(formData.get("curso"));
  if (!course.success) return invalid;
  const sent: (readonly [string, boolean | null])[] = [];
  for (const [key, value] of formData) {
    if (!key.startsWith(PREFIX)) continue;
    const person = z.guid().safeParse(key.slice(PREFIX.length));
    if (!person.success || typeof value !== "string" || !Object.hasOwn(marks, value)) return invalid;
    sent.push([person.data, marks[value as keyof typeof marks]]);
  }
  if (sent.length === 0) return invalid;
  const { error } = await client.rpc("set_course_attendance", { p_activity: course.data, p_marks: Object.fromEntries(sent) });
  if (!error) return { ok: true };
  const { code } = error as { code?: string };
  return { ok: false, error: code === "42501" ? "forbidden" : code === "22023" ? "invalid" : "failed" };
}

/** A própria presença, por curso. Na falha, vazio: o cartão do curso só não mostra a linha. */
export async function readMyAttendance(client: Pick<HouseClient, "rpc">): Promise<ReadonlyMap<string, boolean>> {
  const { data, error } = await client.rpc("my_course_attendance", {});
  const rows = error ? null : myRows.safeParse(data);
  return new Map(rows?.success ? rows.data.map((r) => [r.activity_id, r.present]) : []);
}
