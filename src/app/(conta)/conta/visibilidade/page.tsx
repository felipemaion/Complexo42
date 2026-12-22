import type { Metadata } from "next";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import {
  ITEM_VISIBILITY_FIELDS,
  ITEM_VISIBILITY_STATUS_PARAM,
  itemScopes,
  parseItemVisibilityStatus,
  profileItems,
  readOwnItemVisibility,
} from "@/modules/public-profile";
import { buttonClass, cardClass, noticeClass, PageShell } from "@/modules/ui";
import { requireUserClient } from "@/server/auth/session";
import { setItemVisibilityAction } from "./actions";

const text = instance.publicProfile.visibility;

export const metadata: Metadata = { title: text.title };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

// "Quem vê meu perfil" (#305, ADR 0007 §5.1), no modelo de "Quem vê meu contato": cada opção é um botão que grava na hora
// e funciona sem JavaScript. A escolha só amplia; a coordenação do escopo sempre vê.
export default async function ProfileVisibilityPage({ searchParams }: Props) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  const visibility = client ? await readOwnItemVisibility(client, user.id) : null;
  const status = parseItemVisibilityStatus((await searchParams)[ITEM_VISIBILITY_STATUS_PARAM]);
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      {status && (
        <p role={status === "salva" ? "status" : "alert"} className={noticeClass(status === "salva" ? "success" : "error")}>
          {status === "salva" ? text.saved : text.failed}
        </p>
      )}
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {visibility === null ? (
        <p role="alert" className={noticeClass("error")}>
          {text.loadFailed}
        </p>
      ) : (
        <div className={`${cardClass()} gap-8`}>
          {profileItems.map((item) => (
            <form key={item} action={setItemVisibilityAction} data-testid={`profile-item-${item}`}>
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-2 text-xl font-bold sm:text-2xl">{text.items[item]}</legend>
                <input type="hidden" name={ITEM_VISIBILITY_FIELDS.item} value={item} />
                {itemScopes.map((scope) => {
                  const current = visibility[item] === scope;
                  return (
                    <button
                      key={scope}
                      type="submit"
                      name={ITEM_VISIBILITY_FIELDS.scope}
                      value={scope}
                      aria-pressed={current}
                      className={buttonClass(current ? "choiceSelected" : "choice", "lg")}
                    >
                      <span aria-hidden="true">{current ? "● " : "○ "}</span>
                      {text.scopes[scope]}
                    </button>
                  );
                })}
                <p className="text-lg text-ink-muted">{text.explain[visibility[item]]}</p>
              </fieldset>
            </form>
          ))}
        </div>
      )}
      <p className="max-w-prose text-lg text-ink-muted">{text.note}</p>
    </PageShell>
  );
}
