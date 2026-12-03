"use server";
// A busca de pessoas (#23, #420) recebida por POST. Com nome ou e-mail, o resultado volta como estado da tela: o termo
// não vai para URL nem log. Sem termo, só há filtros não pessoais, e eles vão para a URL (dá para salvar a busca).
// Conforto, não segurança (R15): cada função do banco confere de novo quem pode.
import { notFound, redirect } from "next/navigation";
import { readCoordinationMenu } from "@/modules/access";
import { sessionHouseClient } from "@/modules/houses";
import { parseSearchForm, searchQueryString } from "@/modules/skills";
import { requireUserClient } from "@/server/auth/session";
import { loadSearch, type SearchData } from "./search-data";

export async function searchPeopleAction(_previous: SearchData | null, formData: FormData): Promise<SearchData> {
  const { user, client: authClient } = await requireUserClient();
  const menu = await readCoordinationMenu(authClient, user.id);
  if (!menu.waitlist) notFound();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const { filters, q, page, current, rest, total } = parseSearchForm(formData);
  if (!q) {
    const query = searchQueryString(filters);
    // Mesma URL de antes: o `v` força a tela a recomeçar e tirar o resultado de uma busca por texto anterior.
    const target = query === current ? [query, "v=1"].filter(Boolean).join("&") : query;
    redirect(`/coordenacao/pessoas?${target}`);
  }
  return loadSearch({ client, userId: user.id, filters, q, page, current, rest, total });
}
