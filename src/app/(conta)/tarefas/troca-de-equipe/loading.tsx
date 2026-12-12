import { instance } from "@config/instance";
import { cardClass, PageShell } from "@/modules/ui";

// Enquanto a tela de troca de equipe carrega (#607): o título, o esqueleto e o aviso para leitor de tela.
export default function TeamSwapLoading() {
  const t = instance.teamSwap;
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{t.title}</h1>
      <p role="status" className="text-lg text-ink-muted">
        {t.loading}
      </p>
      <div aria-hidden="true" className={`${cardClass()} flex animate-pulse flex-col gap-3 motion-reduce:animate-none`}>
        <div className="h-6 w-1/3 rounded bg-current opacity-10" />
        <div className="h-4 w-2/3 rounded bg-current opacity-10" />
        <div className="h-11 w-1/2 rounded bg-current opacity-10" />
      </div>
    </PageShell>
  );
}
