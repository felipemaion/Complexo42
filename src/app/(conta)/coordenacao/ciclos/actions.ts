"use server";
// Ações da tela dos ciclos (#607, ADR 0016). Só composição: sessão (JWT, R14) e as funções do banco, que conferem que
// quem chama é a coordenação nacional (R15) e auditam. Cada ação repete o guard da tela, porque é um endpoint.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireCoordinationScreen } from "@/modules/houses";
import {
  closeCycle,
  createCycle,
  parseCycleId,
  parseDatesForm,
  parseWindowForm,
  reopenCycle,
  setCycleDates,
  setCycleWindow,
  startCycle,
  type CycleResult,
  type CyclesClient,
} from "@/modules/cycles";
import { log } from "@/server/log";

const CYCLES_PATH = "/coordenacao/ciclos";

type Done = "created" | "started" | "closed" | "reopened" | "dates" | "window";

/** O guard, o pedido (nulo: formulário inválido, nada vai ao banco) e a volta para a tela com o resultado. */
async function run(done: Done, task: ((client: CyclesClient) => Promise<CycleResult>) | null): Promise<never> {
  const { client } = await requireCoordinationScreen("window");
  if (!task) redirect(`${CYCLES_PATH}?erro=invalid`);
  const result = await task(client);
  if (!result.ok) {
    log.warn("cycle_change_refused", { action: done, reason: result.error });
    redirect(`${CYCLES_PATH}?erro=${result.error}`);
  }
  revalidatePath(CYCLES_PATH);
  // A janela de troca mostra ou esconde "Trocar de casa" e o cartão da página inicial.
  revalidatePath("/casa");
  revalidatePath("/inicio");
  redirect(`${CYCLES_PATH}?ok=${done}`);
}

export async function createCycleAction(form: FormData): Promise<void> {
  const dates = parseDatesForm(form);
  await run("created", dates === null ? null : ((client) => createCycle(client, dates)));
}

export async function startCycleAction(form: FormData): Promise<void> {
  const id = parseCycleId(form);
  await run("started", id === null ? null : ((client) => startCycle(client, id)));
}

export async function closeCycleAction(form: FormData): Promise<void> {
  const id = parseCycleId(form);
  await run("closed", id === null ? null : ((client) => closeCycle(client, id)));
}

export async function reopenCycleAction(form: FormData): Promise<void> {
  const id = parseCycleId(form);
  await run("reopened", id === null ? null : ((client) => reopenCycle(client, id)));
}

export async function saveDatesAction(form: FormData): Promise<void> {
  const id = parseCycleId(form);
  const dates = parseDatesForm(form);
  await run("dates", id === null || dates === null ? null : ((client) => setCycleDates(client, id, dates)));
}

export async function setWindowAction(form: FormData): Promise<void> {
  const window = parseWindowForm(form);
  await run("window", window === null ? null : ((client) => setCycleWindow(client, window)));
}
