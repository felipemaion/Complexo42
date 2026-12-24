// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { instance } from "@config/instance";
import example from "@config/questionnaire.example.json";
import { parseQuestionnaire, toPublicQuestionnaire } from "@/modules/questionnaire";

const actions = vi.hoisted(() => ({
  recordConsentAction: vi.fn(),
  submitAnswersAction: vi.fn(),
  acceptHouseAction: vi.fn(),
  compareHouseAction: vi.fn(),
}));
vi.mock("../server/actions", () => actions);
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

import { saveDraft } from "./answers-draft";
import { HouseFlow } from "./house-flow";

// #315: um deploy troca o app no meio do questionário e o Next recusa a Server Action antiga
// ("Failed to find Server Action"): a promessa REJEITA. A tela nunca pode ficar em "Calculando".
const text = instance.houseSelection;
const questionnaire = toPublicQuestionnaire(parseQuestionnaire(example, instance.houses.map((house) => house.id)));
const outdated = () => Promise.reject(new Error('Failed to find Server Action "abc". This request might be from an older or newer deployment.'));

// Casas com atividades já entregues: o caminho "já sei o que quero fazer" só existe assim (#292).
const delivered = instance.houses.map((house) => ({ ...house, activities: [`Atividade de ${house.name}`] }));
// Cada teste começa sem andamento guardado pelo anterior.
beforeEach(() => window.sessionStorage.clear());

describe("andamento na aba (#797)", () => {
  const ids = questionnaire.items.map((item) => item.id);
  afterEach(cleanup);
  const seed = () =>
    saveDraft(window.sessionStorage, { owner: "u1", version: questionnaire.consentTermVersion }, Object.fromEntries(ids.map((id) => [id, 5 as const])), ids.length - 1);

  it("avisa junto do termo que o andamento fica na aba", () => {
    mount();
    expect(screen.getByTestId("consent-draft-notice").textContent).toBe(text.consentDraftNotice);
    expect(text.consentDraftNotice).toContain("toque em Sair");
    expect(text.consentDraftNotice).not.toMatch(/hora/);
  });

  it("voltar ao termo e recarregar não perde as respostas: volta à primeira pergunta", async () => {
    saveDraft(window.sessionStorage, { owner: "u1", version: questionnaire.consentTermVersion }, { [ids[0]!]: 5 }, 0);
    mount();
    await waitFor(() => screen.getByTestId("question-progress"));
    fireEvent.click(screen.getByRole("button", { name: /Voltar/ }));
    expect(screen.getByTestId("consent-term")).toBeTruthy();
    cleanup();
    mount();
    await waitFor(() => expect(screen.getByTestId("question-progress").textContent).toBe(`1 de ${ids.length}`));
    expect(screen.getAllByRole("radio").filter((r) => r.getAttribute("aria-checked") === "true")).toHaveLength(1);
  });

  it("retoma na última pergunta; termo vencido no envio apaga e não regrava", async () => {
    seed();
    actions.submitAnswersAction.mockResolvedValue({ ok: false, error: "stale_consent" });
    mount();
    await waitFor(() => expect(screen.getByTestId("question-progress").textContent).toBe(`${ids.length} de ${ids.length}`));
    fireEvent.click(screen.getByRole("button", { name: text.finishButton }));
    await waitFor(() => expect(window.sessionStorage.length).toBe(0));
    fireEvent.click(screen.getByRole("button", { name: /Voltar/ }));
    expect(window.sessionStorage.length).toBe(0);
  });
});

const mount = (houses = delivered) => render(createElement(HouseFlow, { owner: "u1", houses, questionnaire, text }));
const choose = (house: { name: string }) => text.chooseButton.replace("{house}", house.name);
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

async function answerEverything() {
  click(text.consentAccept);
  for (let i = 0; i < questionnaire.items.length; i++) {
    const circles = await screen.findAllByRole("radio");
    fireEvent.click(circles[0]!);
    click(i === questionnaire.items.length - 1 ? text.finishButton : text.nextButton);
  }
}

describe("HouseFlow com a Server Action rejeitada (#315)", () => {
  beforeEach(() => {
    actions.recordConsentAction.mockResolvedValue({ ok: true });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("envio das respostas rejeitado: sai do 'Calculando' e mostra o aviso de recarregar", async () => {
    actions.submitAnswersAction.mockImplementation(outdated);
    mount();
    await answerEverything();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(text.errors.app_updated);
    expect(screen.queryByText(text.submitting)).toBeNull();
    // Fica na última pergunta, com a resposta marcada, e dá para enviar de novo.
    expect(screen.getByTestId("question-progress").textContent).toContain(String(questionnaire.items.length));
  });

  it("termo (consentimento) rejeitado: mostra o aviso e continua no termo", async () => {
    actions.recordConsentAction.mockImplementation(outdated);
    mount();
    click(text.consentAccept);
    expect((await screen.findByRole("alert")).textContent).toBe(text.errors.app_updated);
    expect(screen.getByTestId("consent-term")).toBeTruthy();
  });

  it("aceite da casa rejeitado: mostra o aviso e o botão volta a funcionar", async () => {
    actions.acceptHouseAction.mockImplementation(outdated);
    mount();
    click(text.consentDecline);
    click(delivered[0]!.activities[0]!);
    click(choose(delivered[0]!));
    expect((await screen.findByRole("alert")).textContent).toBe(text.errors.app_updated);
    await waitFor(() => expect((screen.getByRole("button", { name: choose(delivered[0]!) }) as HTMLButtonElement).disabled).toBe(false));
  });
});

/** O texto ligado ao botão, que o leitor de tela diz junto. */
const describedBy = (button: HTMLElement) => document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent;

describe("HouseFlow: escolher outra casa confirma uma vez só (#803)", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("o botão diz o nome da casa e grava na hora, sem abrir outra tela; se falhar, a comparação continua", async () => {
    const [suggested, other] = delivered as [(typeof delivered)[number], (typeof delivered)[number]];
    actions.recordConsentAction.mockResolvedValue({ ok: true });
    actions.submitAnswersAction.mockResolvedValue({ ok: true, houseId: suggested.id, chart: [], compareToken: "tok" });
    actions.compareHouseAction.mockResolvedValue({ ok: true, basis: "answers", expectations: [], average: { status: "few" } });
    actions.acceptHouseAction.mockResolvedValue({ ok: false, error: "failed" });
    mount();
    await answerEverything();
    // A sugestão do questionário continua se aceitando.
    const accept = await screen.findByRole("button", { name: text.acceptButton });
    // Um toque já grava: antes dele, a pessoa sabe que a troca depende de estar aberta (ADR 0016).
    expect(describedBy(accept)).toBe(text.chooseNotice);
    click(text.chooseOtherButton);
    fireEvent.click(screen.getByTestId(`compare-house-${other.id}`));
    await screen.findByTestId("expectations");
    expect(describedBy(screen.getByTestId("compare-confirm"))).toBe(text.chooseNotice);
    click(choose(other));
    expect((await screen.findByRole("alert")).textContent).toBe(text.errors.failed);
    expect(actions.acceptHouseAction.mock.calls).toEqual([[{ houseId: other.id, joinMethod: "self" }]]);
    expect(screen.getByTestId("compare-houses")).toBeTruthy();
  });
});

describe("HouseFlow: quem recusa o termo nunca fica sem caminho", () => {
  afterEach(cleanup);
  const placeholder = instance.houses.map((house) => ({ ...house, activities: [`[PREENCHER] Atividade de ${house.name}`] }));
  const names = () => instance.houses.map((house) => screen.queryByRole("button", { name: house.name }));

  it("com as atividades por preencher, as casas aparecem pelo nome", () => {
    mount(placeholder);
    click(text.consentDecline);
    expect(screen.getByRole("heading", { name: text.housesTitle })).toBeTruthy();
    expect(names().every(Boolean)).toBe(true);
    expect(screen.queryByText(/PREENCHER/)).toBeNull();
    for (const house of instance.houses) expect(screen.queryByText(house.description)).toBeNull();
    click(instance.houses[1]!.name);
    expect(screen.getByTestId("house-name").textContent).toBe(instance.houses[1]!.name);
  });

  it("com parte entregue, a casa sem atividade entra pelo nome", () => {
    mount([delivered[0]!, ...placeholder.slice(1)]);
    click(text.consentDecline);
    expect(screen.getByRole("button", { name: delivered[0]!.activities[0]! })).toBeTruthy();
    expect(names().slice(1).every(Boolean)).toBe(true);
    // Atividades e nomes de casa não se misturam na mesma lista.
    const [byActivity, byHouse] = screen.getAllByRole("list");
    expect(byActivity!.textContent).toBe(delivered[0]!.activities[0]);
    expect(byHouse!.textContent).toBe(instance.houses.slice(1).map((house) => house.name).join(""));
    expect(screen.getByText(text.orByHouse)).toBeTruthy();
    expect(screen.queryByText(/PREENCHER/)).toBeNull();
  });

  it("com todas entregues, só as atividades, como antes", () => {
    mount();
    click(text.consentDecline);
    expect(screen.getByRole("heading", { name: text.activitiesTitle })).toBeTruthy();
    expect(names().some(Boolean)).toBe(false);
    expect(screen.queryByText(text.orByHouse)).toBeNull();
  });
});
