"use server";
// Gravar a presença de um curso presencial (#741). Só composição: sessão (JWT, R14) e o banco decide quem marca (R15).
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { saveAttendance } from "@/modules/activities";
import { sessionHouseClient } from "@/modules/houses";
import { isUuid } from "@/modules/teams";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

export async function saveAttendanceAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const id = formData.get("curso");
  if (!isUuid(id)) redirect("/casa#cursos");
  const page = `/casa/presenca/${id.toLowerCase()}`;
  const client = await sessionHouseClient();
  if (!client) redirect(`${page}?erro=failed`);
  const result = await saveAttendance(client, formData);
  if (!result.ok) {
    log.warn("attendance_refused", { reason: result.error });
    redirect(`${page}?erro=${result.error}`);
  }
  revalidatePath(page);
  redirect(`${page}?ok=1`);
}
