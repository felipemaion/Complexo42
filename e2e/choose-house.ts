import { expect, type Page } from "@playwright/test";

/**
 * Leva quem está em /casa até a apresentação de uma casa. Pelo caminho direto ("já sei o que quero fazer") quando ele existe;
 * enquanto as atividades da instância são marcador (#292) ele não aparece, e vai pelo questionário (tudo na primeira opção).
 */
export async function openHousePresentation(page: Page): Promise<{ id: string; name: string; joinMethod: "self" | "questionnaire" }> {
  const accept = page.getByRole("button", { name: "Aceito e quero responder" });
  await expect(accept).toBeVisible();
  const decline = page.getByRole("button", { name: "Não aceito, prefiro escolher a casa" });
  const direct = (await decline.count()) > 0;
  if (direct) {
    await decline.click();
    await page.getByRole("main").getByRole("listitem").getByRole("button").first().click();
  } else {
    await accept.click();
    const progress = page.getByTestId("question-progress");
    await expect(progress).toBeVisible();
    const total = Number((await progress.textContent())!.split(" de ")[1]);
    for (let i = 1; i <= total; i++) {
      await expect(progress).toHaveText(`${i} de ${total}`);
      await page.getByRole("radio").first().click();
      await page.getByRole("button", { name: i === total ? "Ver o resultado" : "Próxima" }).click();
    }
  }
  const houseName = page.getByTestId("house-name");
  await expect(houseName).toBeVisible();
  const name = (await houseName.textContent())!.trim();
  return { id: name.toLowerCase(), name, joinMethod: direct ? "self" : "questionnaire" };
}
