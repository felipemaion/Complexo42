import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { readTemplateAnchors, readTemplates, splitTemplates, type TemplateSummary } from "@/modules/team-work";
import { TASKS_PATH, TEMPLATES_PATH, templatePath, templateUsePath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { KeptForm, KeptSubmit } from "../kept-form";
import { Field, inputClass, Outcome } from "../forms";
import { keptTemplateAction, templateAction } from "./actions";
import { whoCanUse, whoCanUseShort } from "./template-parts";

const text = instance.teamWork;
const t = text.templates;

export const metadata: Metadata = { title: t.title };

function TemplateCard({ template }: Readonly<{ template: TemplateSummary }>) {
  const count = template.taskCount === 1 ? t.tasksOne : t.tasksCount.replace("{count}", String(template.taskCount));
  const where = template.anchorName ? t.anchorOf.replace("{unit}", () => template.anchorName ?? "") : null;
  return (
    <li className={`${cardClass()} flex min-w-0 flex-col gap-1`} data-testid="template">
      <h3 className="text-lg font-bold break-words">
        <Link href={templatePath(template.id)} className={textLinkClass()}>
          {template.title}
        </Link>
      </h3>
      {template.archived && <p className="w-fit rounded bg-soft px-2 text-base font-semibold">{t.archived}</p>}
      <p className="text-base break-words text-ink-muted">{[where, count].filter(Boolean).join(" · ")}</p>
      {/* O resumo à vista; a lista completa para o leitor de tela e no editor. */}
      <p className="text-base break-words">
        {t.whoTitle}: <span aria-hidden="true">{whoCanUseShort(template.spheres)}</span>
        <span className="sr-only">{whoCanUse(template.spheres)}</span>
      </p>
      {!template.archived && (
        <Link href={templateUsePath(template.id)} className={`${buttonClass("secondary", "md")} mt-2 w-fit`}>
          {t.use}
          <span className="sr-only">: {template.title}</span>
        </Link>
      )}
    </li>
  );
}

function Section({ id, title, empty, list }: Readonly<{ id: string; title: string; empty: string; list: TemplateSummary[] }>) {
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3">
      <h2 id={id} className="text-xl font-bold">
        {title}
      </h2>
      {list.length === 0 ? (
        <p className="text-base text-ink-muted">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {list.map((template) => (
            <TemplateCard key={template.id} template={template} />
          ))}
        </ul>
      )}
    </section>
  );
}

// Modelos de missão (ADR 0025): "Meus modelos", "Disponíveis para mim", a busca e "Novo modelo". O modelo nasce "Só eu";
// as esferas ficam no editor, onde a âncora já está escolhida e as opções dependem dela.
export default async function TemplatesPage({ searchParams }: Readonly<{ searchParams: Promise<{ erro?: string; ok?: string; busca?: string }> }>) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const [list, anchors, query] = await Promise.all([readTemplates(client, user.id), readTemplateAnchors(client, user.id), searchParams]);
  const search = typeof query.busca === "string" ? query.busca.slice(0, 120) : "";
  const { mine, available } = splitTemplates(list ?? [], search);
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{t.title}</h1>
      <p className="text-lg">{t.intro}</p>
      <Outcome ok={query.ok} error={query.erro} />
      {anchors.length === 0 ? (
        <p className="text-base text-ink-muted">{t.noAnchor}</p>
      ) : (
        <details className="group min-w-0" id="novo-modelo" data-testid="new-template" open={query.erro !== undefined}>
          <summary className={`${buttonClass("primary", "md")} w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
            <span aria-hidden="true">+ </span>
            {t.newTitle}
          </summary>
          <KeptForm action={templateAction} keptAction={keptTemplateAction} errors={text.errors} className="flex flex-col gap-3 pt-3">
            <input type="hidden" name="acao" value="tpl_create" />
            <Field label={t.anchorLabel}>
              <select name="ancora" required className={inputClass} aria-describedby="ancora-dica">
                {anchors.map((anchor) => (
                  <option key={anchor.id} value={anchor.id}>
                    {anchor.name}
                  </option>
                ))}
              </select>
            </Field>
            <p id="ancora-dica" className="text-base text-ink-muted">
              {t.anchorHint}
            </p>
            <Field label={text.titleLabel}>
              <input name="titulo" required pattern=".*\S.*" minLength={3} maxLength={120} className={inputClass} />
            </Field>
            <Field label={text.descriptionLabel}>
              <textarea name="descricao" maxLength={1000} rows={3} className={inputClass} />
            </Field>
            <p className="text-base text-ink-muted">{text.noPersonalData}</p>
            <KeptSubmit className={buttonClass("primary", "md")} pendingLabel={instance.activities.saving}>
              {t.create}
            </KeptSubmit>
          </KeptForm>
        </details>
      )}
      {list === null ? (
        <p role="alert" className={noticeClass("error")}>
          {text.errors.failed}
        </p>
      ) : (
        <>
          <form role="search" action={TEMPLATES_PATH} className="flex min-w-0 flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1">
              <Field label={t.searchLabel}>
                <input type="search" name="busca" defaultValue={search} maxLength={120} className={inputClass} />
              </Field>
            </div>
            <button type="submit" className={buttonClass("secondary", "md")}>
              {t.searchButton}
            </button>
            {search && (
              <Link href={TEMPLATES_PATH} className={textLinkClass()}>
                {t.searchClear}
              </Link>
            )}
          </form>
          {search && mine.length + available.length === 0 && <p className="text-base">{t.searchNone.replace("{search}", () => search)}</p>}
          <Section id="meus-modelos" title={t.mine} empty={t.mineEmpty} list={mine} />
          <Section id="modelos-disponiveis" title={t.available} empty={t.availableEmpty} list={available} />
        </>
      )}
      <Link href={TASKS_PATH} className={`${textLinkClass()} self-center`}>
        {text.title}
      </Link>
    </PageShell>
  );
}
