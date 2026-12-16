// "Para fazer agora" no topo da tela de coordenação (#678): um cartão por fila com o que espera, cada um leva à fila.
import Link from "next/link";
import { instance } from "@config/instance";
import type { PendingCard } from "@/modules/navigation";
import { noticeClass } from "@/modules/ui";

const text = instance.coordination.pending;

/** `cards` nulo quando a contagem falhou: avisa, sem esconder os comandos da tela. */
export function PendingSection({ cards }: Readonly<{ cards: readonly PendingCard[] | null }>) {
  return (
    <section aria-labelledby="pending" className="flex flex-col gap-3" data-testid="pending">
      <h2 id="pending" className="text-xl font-bold">
        {text.title}
      </h2>
      {cards === null ? (
        <p role="alert" className={noticeClass("error")}>
          {text.error}
        </p>
      ) : cards.length === 0 ? (
        <p className="text-lg text-ink-muted">{text.none}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((card) => {
            const count = card.cap === null ? String(card.total) : `${card.cap}+`;
            const label = text.queues[card.queue][card.total === 1 ? "one" : "many"];
            return (
              <li key={card.queue}>
                {/* O número entra no nome: o comando da mesma fila, abaixo, é outro link. */}
                <Link href={card.href} className="flex h-full min-h-11 items-center gap-3 rounded-card border border-primary bg-surface px-4 py-3 text-ink no-underline shadow-card hover:bg-soft">
                  <span className="min-w-12 text-3xl font-bold text-primary-ink tabular-nums">{count}</span>{" "}
                  <span className="font-semibold">{label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
