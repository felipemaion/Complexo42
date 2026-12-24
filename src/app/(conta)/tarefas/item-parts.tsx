// Subitens das tarefas (ADR 0025 §1): o progresso, a lista que se marca e a edição. Cada caixa é um formulário próprio
// e funciona sem JavaScript; o estado vai em texto e forma (☑/☐), não só em cor. Quem pode, o banco confere (R15).
import { instance } from "@config/instance";
import { itemsProgress, type TaskItem } from "@/modules/team-work";
import { buttonClass } from "@/modules/ui";
import { workAction } from "./actions";
import { ActionButton, Field, Hidden, inputClass } from "./forms";
import type { Back } from "./place";

const text = instance.teamWork;
const MAX_ITEMS = 20;

const progressText = (done: number, total: number) => text.itemsProgress.replace("{done}", String(done)).replace("{total}", String(total));

/** "2/5" curto no quadro, na lista e no Gantt; o leitor de tela ouve a frase inteira. */
export function ItemsBadge({ items }: Readonly<{ items: readonly TaskItem[] }>) {
  const progress = itemsProgress(items);
  if (!progress) return null;
  return (
    <span className="text-base text-ink-muted" data-testid="items-badge">
      <span aria-hidden="true">☑ {text.itemsShort.replace("{done}", String(progress.done)).replace("{total}", String(progress.total))}</span>
      <span className="sr-only">{progressText(progress.done, progress.total)}</span>
    </span>
  );
}

/** A lista de subitens do cartão: quem pode marcar vê botões; os demais, o estado em texto. */
export function Checklist({ items, canMark, back }: Readonly<{ items: readonly TaskItem[]; canMark: boolean; back: Back }>) {
  const progress = itemsProgress(items);
  if (!progress) return null;
  const percent = Math.round((progress.done / progress.total) * 100);
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={text.itemsTitle} data-testid="checklist">
      <p className="text-base font-semibold">{progressText(progress.done, progress.total)}</p>
      <div aria-hidden="true" className="h-2 w-full max-w-xs overflow-hidden rounded-control bg-soft">
        <div className="h-full bg-success" style={{ width: `${percent}%` }} />
      </div>
      <ul className="flex min-w-0 flex-col gap-1">
        {items.map((item) => (
          <li key={item.id} className="min-w-0">
            {canMark ? (
              <form action={workAction}>
                <Hidden action="item_done" target={item.id} back={back} />
                <input type="hidden" name="valor" value={item.done ? "0" : "1"} />
                <button type="submit" aria-pressed={item.done} className="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-control px-1 text-left text-base">
                  <span aria-hidden="true" className="text-xl">
                    {item.done ? "☑" : "☐"}
                  </span>
                  <span className={`break-words ${item.done ? "text-ink-muted line-through" : ""}`}>{item.title}</span>
                </button>
              </form>
            ) : (
              <p className="flex min-w-0 items-center gap-3 text-base">
                <span aria-hidden="true" className="text-xl">
                  {item.done ? "☑" : "☐"}
                </span>
                <span className={`break-words ${item.done ? "text-ink-muted line-through" : ""}`}>{item.title}</span>
                <span className="sr-only">({item.done ? text.itemDone : text.itemOpen})</span>
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Dentro de "Ajustar tarefa": acrescentar e tirar subitens (quem pode ajustar a tarefa). */
export function ItemsEditor({ taskId, title, items, back }: Readonly<{ taskId: string; title: string; items: readonly TaskItem[]; back: Back }>) {
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="items-editor">
      <h5 className="text-base font-bold">{text.itemsTitle}</h5>
      {items.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-2">
          {items.map((item) => (
            <li key={item.id} className="flex min-w-0 flex-wrap items-center gap-3">
              <span className="min-w-0 flex-1 text-base break-words">{item.title}</span>
              <ActionButton action="item_remove" target={item.id} back={back} label={text.removeItem} about={item.title} />
            </li>
          ))}
        </ul>
      )}
      {items.length >= MAX_ITEMS ? (
        <p className="text-base text-ink-muted">{text.itemsFull}</p>
      ) : (
        <form action={workAction} className="flex flex-col gap-3">
          <Hidden action="item_add" target={taskId} back={back} />
          <Field label={text.newItemLabel}>
            <input name="subitem" required pattern=".*\S.*" maxLength={120} className={inputClass} />
          </Field>
          <button type="submit" className={`${buttonClass("secondary", "md")} self-start`} aria-label={`${text.addItem}: ${title}`}>
            {text.addItem}
          </button>
        </form>
      )}
    </div>
  );
}
