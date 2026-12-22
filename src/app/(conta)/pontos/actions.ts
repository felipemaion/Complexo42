"use server";
// Corrigir pontos (#32). Só composição: sessão (JWT, R14), o formulário conferido e `adjust_points`, que decide quem pode
// (R15) e grava o audit. Só o código curto do erro volta pela URL.
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sessionHouseClient } from "@/modules/houses";
import { adjustPoints, parseAdjustForm } from "@/modules/points";
import { isUuid } from "@/modules/teams";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

export async function adjustPointsAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const client = await sessionHouseClient();
  const person = formData.get("pessoa");
  if (!client || !isUuid(person)) notFound();
  const path = `/pessoas/${person.toLowerCase()}/pontos`;
  const input = parseAdjustForm(formData);
  if (!input) redirect(`${path}?erro=invalid`);
  const result = await adjustPoints(client, input);
  if (!result.ok) {
    log.warn("points_adjust_refused", { reason: result.error });
    redirect(`${path}?erro=${result.error}`);
  }
  revalidatePath(path);
  redirect(`${path}?ok=1`);
}
