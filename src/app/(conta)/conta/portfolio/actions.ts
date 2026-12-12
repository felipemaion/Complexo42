"use server";
// Server actions do portfólio (#70). Só composição: sessão (JWT, R14), leitura do pedido e o serviço do módulo.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  addPortfolioItem,
  parsePortfolioItem,
  PORTFOLIO_FIELDS,
  PORTFOLIO_PATH,
  removePortfolioItem,
  type PortfolioClient,
  type PortfolioState,
} from "@/modules/portfolio";
import { requireUserClient } from "@/server/auth/session";

export async function addPortfolioItemAction(_state: PortfolioState, formData: FormData): Promise<PortfolioState> {
  const { user, client } = await requireUserClient();
  const read = (name: string) => {
    const value = formData.get(name);
    return typeof value === "string" ? value : "";
  };
  const draft = { title: read(PORTFOLIO_FIELDS.title), url: read(PORTFOLIO_FIELDS.url), kind: read(PORTFOLIO_FIELDS.kind) };
  const parsed = parsePortfolioItem(formData);
  if (!parsed.ok) return { status: "error", error: parsed.error, draft };
  const result = await addPortfolioItem(client as unknown as PortfolioClient, user.id, parsed.item);
  if (result !== "done") return { status: "error", error: result, draft };
  revalidatePath(PORTFOLIO_PATH);
  return { status: "done" };
}

export async function removePortfolioItemAction(formData: FormData): Promise<void> {
  const { user, client } = await requireUserClient();
  const ok = await removePortfolioItem(client as unknown as PortfolioClient, user.id, formData.get(PORTFOLIO_FIELDS.item));
  revalidatePath(PORTFOLIO_PATH);
  redirect(`${PORTFOLIO_PATH}?feito=${ok ? "removido" : "erro"}`);
}
