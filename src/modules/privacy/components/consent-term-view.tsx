import { noticeClass } from "@/modules/ui";
import type { ConsentTerm } from "../domain/consent";

// O texto do termo (#11), vindo de config/consent.ts. Só apresentação: letra grande, títulos
// claros e listas curtas, para o público que inclui pessoas mais velhas.
// Na conta (#540) o termo é só leitura: a página tem o próprio título (`titleTag="h2"`) e troca a introdução, que
// fala da caixa de aceite. Quem já aceitou outra versão vê antes o resumo do que mudou (`showChanges`).
// Na página pública (/privacidade) não há introdução (`intro=""`).
type Props = { readonly term: ConsentTerm; readonly titleTag?: "h1" | "h2"; readonly intro?: string; readonly showChanges?: boolean };

export function ConsentTermView({ term, titleTag: Title = "h1", showChanges = false, intro = showChanges ? term.changes.intro : term.intro }: Readonly<Props>) {
  return (
    <article className="flex flex-col gap-6" data-testid="consent-term" data-version={term.version}>
      <Title className="text-3xl font-bold sm:text-4xl">{term.title}</Title>
      {intro && <p className="text-lg leading-relaxed">{intro}</p>}
      {showChanges && (
        <section aria-labelledby="consent-changes" className={noticeClass("info")} data-testid="consent-changes">
          <h2 id="consent-changes" className="text-xl font-bold sm:text-2xl">
            {term.changes.title}
          </h2>
          <ul className="mt-3 list-disc space-y-2 pl-6 text-lg leading-relaxed">
            {term.changes.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      )}
      {term.sections.map((section) => (
        <section key={section.heading} className="flex flex-col gap-3">
          <h2 className="text-xl font-bold sm:text-2xl">{section.heading}</h2>
          {section.paragraphs.map((paragraph) => (
            <p key={paragraph} className="text-lg leading-relaxed">
              {paragraph}
            </p>
          ))}
          {section.rows.length > 0 && (
            <dl className="flex flex-col gap-3">
              {section.rows.map((row) => (
                <div key={row.label}>
                  <dt className="text-lg font-semibold">{row.label}</dt>
                  <dd className="text-lg leading-relaxed text-ink-muted">{row.text}</dd>
                </div>
              ))}
            </dl>
          )}
          {section.bullets.length > 0 && (
            <ul className="list-disc space-y-2 pl-6 text-lg leading-relaxed marker:text-ink-muted">
              {section.bullets.map((bullet) => (
                <li key={bullet}>{bullet}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </article>
  );
}
