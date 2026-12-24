// A moldura do painel da aba Tarefas (#719): à direita da lista no computador, a tela inteira no celular. Quem o usa é a
// tarefa aberta e "Nova tarefa". Fechar é um link, sem JavaScript.
import Link from "next/link";
import { instance } from "@config/instance";
import { buttonClass } from "@/modules/ui";
import { PanelFocus } from "./panel-focus";
import { placePath, type TaskPlace } from "./place";

const words = instance.teamWork.taskPanel;
const TITLE_ID = "painel-titulo";

/** `place`: a lista por baixo. `returnTo`: o id de onde a pessoa saiu (o cartão ou o botão), para onde o fechar volta. */
export function SidePanel({ title, place, returnTo, testId, children }: Readonly<{ title: string; place: TaskPlace; returnTo: string; testId: string; children?: React.ReactNode }>) {
  return (
    <section
      aria-labelledby={TITLE_ID}
      className="flex min-w-0 flex-col gap-4 rounded-card border border-line bg-surface p-5 shadow-card lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:self-start lg:overflow-y-auto"
      data-testid={testId}
    >
      <PanelFocus titleId={TITLE_ID} returnTo={returnTo} />
      <Link href={`${placePath(place)}#${returnTo}`} className={`${buttonClass("secondary", "md")} w-fit lg:self-end`}>
        <span className="lg:hidden">
          <span aria-hidden="true">← </span>
          {words.back}
        </span>
        <span className="hidden lg:inline">
          {words.close}
          <span aria-hidden="true"> ×</span>
        </span>
      </Link>
      <h2 id={TITLE_ID} tabIndex={-1} className="text-2xl font-bold break-words focus:outline-none">
        {title}
      </h2>
      {children}
    </section>
  );
}
