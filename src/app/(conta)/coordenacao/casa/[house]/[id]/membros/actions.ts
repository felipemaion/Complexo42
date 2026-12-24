"use server";
// Encerrar o vínculo de casa de um membro (#702, ADR 0017). Só composição: sessão com o JWT de quem está logado (R14)
// e a RPC auditada decide quem alcança, nunca o próprio vínculo (R15). A volta é para a lista da mesma tela.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { instance } from "@config/instance";
import { endHouseMembership, sessionHouseClient, setSeries } from "@/modules/houses";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

const COORDINATION_PATH = "/coordenacao";

export async function endHouseMembershipAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const house = z
    .string()
    .refine((id) => instance.houses.some((h) => h.id === id))
    .safeParse(formData.get("casa"));
  const unit = z.uuid().safeParse(formData.get("unidade"));
  if (!house.success || !unit.success) redirect(COORDINATION_PATH);
  const back = `${COORDINATION_PATH}/casa/${house.data}/${unit.data}/membros`;
  const client = await sessionHouseClient();
  if (!client) redirect(`${back}?erro=failed`);
  const result = await endHouseMembership(client, formData.get("pessoa"));
  if (!result.ok) {
    log.warn("house_membership_end_refused", { reason: result.error });
    redirect(`${back}?erro=${result.error === "forbidden" ? "forbidden" : "failed"}`);
  }
  revalidatePath(back);
  redirect(`${back}?encerrado=1`);
}

export async function setSeriesAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const house = z
    .string()
    .refine((id) => instance.houses.some((h) => h.id === id))
    .safeParse(formData.get("casa"));
  const unit = z.uuid().safeParse(formData.get("unidade"));
  if (!house.success || !unit.success) redirect(COORDINATION_PATH);
  const back = `${COORDINATION_PATH}/casa/${house.data}/${unit.data}/membros`;
  const client = await sessionHouseClient();
  if (!client) redirect(`${back}?erro_serie=failed`);
  const result = await setSeries(client, formData.get("pessoa"), formData.get("mudanca"));
  if (!result.ok) {
    log.warn("series_change_refused", { reason: result.error });
    redirect(`${back}?erro_serie=${result.error}`);
  }
  revalidatePath(back);
  redirect(`${back}?serie=1`);
}
