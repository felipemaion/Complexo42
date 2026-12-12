import { instance } from "@config/instance";
import { cardClass, PageShell } from "@/modules/ui";

// Enquanto a tela dos ciclos carrega (#607): o título e o esqueleto dos blocos, e o aviso para leitor de tela.
export default function CyclesLoading() {
  const t = instance.cycles;
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{t.title}</h1>
      <p role="status" className="text-lg text-ink-muted">
        {t.loading}
      </p>
      {[0, 1, 2].map((block) => (
        <div key={block} aria-hidden="true" className={`${cardClass()} flex animate-pulse flex-col gap-3 motion-reduce:animate-none`}>
          <div className="h-6 w-1/3 rounded bg-current opacity-10" />
          <div className="h-4 w-2/3 rounded bg-current opacity-10" />
          <div className="h-11 w-1/2 rounded bg-current opacity-10" />
        </div>
      ))}
    </PageShell>
  );
}
