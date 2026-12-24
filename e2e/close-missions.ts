import { expect } from "@playwright/test";

type Admin = (path: string, init?: RequestInit) => Promise<Response>;

const IN_PROGRESS = "in.(todo,doing,delivered)";

/**
 * Cancela, pela chave de serviço do stack local, as missões abertas criadas por estas pessoas. Cancela em vez de concluir,
 * com as tarefas em aberto junto, como `cancel_team_mission`: missão concluída não pode ter tarefa em aberto.
 */
export async function closeMissions(admin: Admin, people: readonly string[]): Promise<void> {
  if (people.length === 0) return;
  const open = `/rest/v1/team_missions?created_by=in.(${people.join(",")})&status=eq.open`;
  const read = async (): Promise<string[]> => {
    const res = await admin(`${open}&select=id`);
    expect(res.ok, "ler as missões do spec").toBe(true);
    return ((await res.json()) as { id: string }[]).map((mission) => mission.id);
  };
  const cancel = async (path: string, body: Record<string, string>) => {
    const res = await admin(path, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify(body) });
    expect(res.ok, `fechar as missões do spec: ${path.split("?")[0]}`).toBe(true);
  };
  const ids = await read();
  if (ids.length === 0) return;
  await cancel(`/rest/v1/team_tasks?mission_id=in.(${ids.join(",")})&status=${IN_PROGRESS}`, { status: "cancelled" });
  await cancel(open, { status: "cancelled", closed_at: new Date().toISOString() });
  expect(await read(), "missões do spec ainda abertas").toEqual([]);
}
