"use server";
// Server actions das denúncias (ADR 0023 §9). Só composição: sessão (JWT, R14), o que veio do formulário conferido e o
// banco decidindo quem pode (R15). A conversa volta no estado da ação: nada dela vai para o endereço, e abrir nunca
// acontece num GET (cada abertura é auditada).
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { instance } from "@config/instance";
import { parseReportReason, reportOutcomes } from "@/modules/messages/domain/message";
import type { MessagesClient } from "@/modules/messages/server/messages";
import { openReportedConversation, readReports, resolveReport, type Opened } from "@/modules/messages/server/reports";
import { requireUserClient } from "@/server/auth/session";

const PATH = "/coordenacao/denuncias";

export type OpenState = { status: "idle" } | Opened | { status: "error"; error: "reason" };

async function session() {
  if (!instance.messages.enabled) notFound();
  const { client } = await requireUserClient();
  return client as unknown as MessagesClient;
}

function expected<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : notFound();
}

export async function openReportAction(_state: OpenState, form: FormData): Promise<OpenState> {
  const client = await session();
  const id = expected(z.guid(), form.get("denuncia"));
  const reason = parseReportReason(form.get("motivo"));
  if (!reason) return { status: "error", error: "reason" };
  const report = (await readReports(client))?.find((row) => row.id === id);
  if (!report) return { status: "error", error: "unavailable" };
  return openReportedConversation(client, { id, reporterId: report.reporter?.id ?? null, reportedId: report.reported?.id ?? null }, reason);
}

export async function resolveReportAction(form: FormData): Promise<void> {
  const client = await session();
  const id = expected(z.guid(), form.get("denuncia"));
  const outcome = expected(z.enum(reportOutcomes), form.get("desfecho"));
  const result = await resolveReport(client, id, outcome);
  revalidatePath(PATH);
  redirect(result.status === "done" ? `${PATH}?ok=resolved` : `${PATH}?erro=${result.error}`);
}
