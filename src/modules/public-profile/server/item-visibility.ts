// Quem vê as habilidades e o portfólio (#305), com o JWT da pessoa (R14). Só o código do erro vai ao registro (R11).
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";
import { log } from "@/server/log";
import { itemVisibilityFromRows, type ItemScope, type ItemVisibility, type ProfileItem } from "../domain/item-visibility";

const rows = z.array(z.object({ item: z.string(), scope: z.string() }));

function errorCode(error: unknown): string {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code.slice(0, 16) : "unknown";
}

/** A escolha atual da própria pessoa. `null`: a leitura falhou (a tela avisa, em vez de mostrar uma escolha errada). */
export async function readOwnItemVisibility(client: HouseClient, userId: string): Promise<ItemVisibility | null> {
  const { data, error } = await client.from("profile_item_visibility").select("item,scope").eq("profile_id", userId);
  const parsed = error ? null : rows.safeParse(data ?? []);
  if (!parsed?.success) {
    log.error("item_visibility_read_failed", { reason: error ? errorCode(error) : "unexpected_shape" });
    return null;
  }
  return itemVisibilityFromRows(parsed.data);
}

/** Grava a escolha de um item. Vale na hora: a próxima leitura de qualquer pessoa já a usa. */
export async function setItemVisibility(client: HouseClient, choice: { item: ProfileItem; scope: ItemScope }): Promise<boolean> {
  const { error } = await client.rpc("set_profile_item_visibility", { p_item: choice.item, p_scope: choice.scope });
  if (error) log.warn("item_visibility_save_failed", { reason: errorCode(error) });
  return !error;
}
