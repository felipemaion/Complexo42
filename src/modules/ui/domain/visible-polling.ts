// Consulta periódica das telas (ADR 0023): só com a aba visível, e na hora ao voltar a ela. Sem Realtime.
export const pollIntervalMs = 30_000;

type VisibilityDocument = {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener: (type: "visibilitychange", listener: () => void) => void;
  removeEventListener: (type: "visibilitychange", listener: () => void) => void;
};

/** Devolve a função que para. Uma consulta de cada vez; a que falha fica para a próxima. */
export function pollWhileVisible(run: () => Promise<void>, doc: VisibilityDocument): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    void run()
      .catch(() => {})
      .finally(() => (busy = false));
  };
  const pause = () => clearInterval(timer);
  const resume = () => {
    pause();
    timer = setInterval(tick, pollIntervalMs);
  };
  const onChange = () => {
    if (doc.visibilityState !== "visible") return pause();
    tick();
    resume();
  };
  doc.addEventListener("visibilitychange", onChange);
  if (doc.visibilityState === "visible") resume();
  return () => {
    pause();
    doc.removeEventListener("visibilitychange", onChange);
  };
}
