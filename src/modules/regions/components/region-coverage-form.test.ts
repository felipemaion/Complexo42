// @vitest-environment jsdom
// Áreas da região (#528): o Salvar grava o que a prévia mostrou. Só habilita com o pedido (áreas e decisões) igual ao
// da última prévia bem-sucedida; escolher uma decisão refaz a prévia; um Salvar recusado limpa as decisões e refaz a
// prévia sozinho, com o aviso de que a situação mudou.
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { instance } from "@config/instance";
import type { CoverageResult } from "../domain/coverage";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { RegionCoverageForm } from "./region-coverage-form";

const text = instance.coordination.regions.coverage;
const REGION = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const STATE = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const TEAM = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";
const SANTO_ANDRE = 3547809;
const NORTH = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";
const WEST = "3c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e7f";
const EMPTY = "4d5e6f7a-8b9c-4dae-9f2a-3b4c5d6e7f8a";
const units = [
  { id: STATE, name: "São Paulo (estado)" },
  { id: REGION, name: "Região de teste" },
  { id: NORTH, name: "Norte" },
  { id: WEST, name: "Oeste" },
  { id: EMPTY, name: "Vazia" },
];
/** Santo André é do Norte hoje: marcá-la tira área dele. */
const owners = [{ unit: NORTH, municipality: SANTO_ANDRE, district: null }];

const ok = (decided?: string): CoverageResult => ({
  ok: true,
  summary: {
    areas: 1,
    members_moved: 1,
    members_to_state: 0,
    teams_moved: decided === REGION ? 1 : 0,
    moved_teams: decided === REGION ? [{ team: TEAM, from: STATE, to: REGION }] : [],
    mixed_teams: [{ team: TEAM, decision_required: decided === undefined, ...(decided ? { decided } : {}), targets: [STATE, REGION] }],
    region_members: [{ unit: REGION, members: 1 }],
  },
  teams: { [TEAM]: "Equipe mista" },
});

function mount(preview: (raw: unknown) => Promise<CoverageResult>, save: (raw: unknown) => Promise<CoverageResult>) {
  render(
    createElement(RegionCoverageForm, {
      regionId: REGION,
      municipalities: [{ code: SANTO_ANDRE, name: "Santo André" }],
      initial: { municipalities: [], districts: [] },
      coveredDistricts: [],
      stateId: STATE,
      owners,
      units,
      text,
      actions: { preview, save, districts: async () => [] },
    }),
  );
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "santo" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Santo André" }));
}

const saveButton = () => screen.getByRole("button", { name: text.save });
const request = (decisions: Record<string, string>) => ({ regionId: REGION, municipalities: [SANTO_ANDRE], districts: [], decisions });

afterEach(cleanup);

describe("RegionCoverageForm: Salvar = o que a prévia mostrou", () => {
  it("só habilita depois da prévia; escolher a decisão refaz a prévia com ela, e o Salvar leva a mesma decisão", async () => {
    const preview = vi.fn(async (raw: unknown) => ok((raw as { decisions: Record<string, string> }).decisions[TEAM]));
    const save = vi.fn(async () => ok(REGION));
    mount(preview, save);
    expect(saveButton()).toHaveProperty("disabled", true);

    fireEvent.click(screen.getByRole("button", { name: text.preview }));
    await waitFor(() => expect(saveButton()).toHaveProperty("disabled", false));
    expect(preview).toHaveBeenLastCalledWith(request({}));

    fireEvent.click(screen.getByRole("radio", { name: "Região de teste" }));
    expect(saveButton()).toHaveProperty("disabled", true);
    await waitFor(() => expect(preview).toHaveBeenLastCalledWith(request({ [TEAM]: REGION })));
    await waitFor(() => expect(saveButton()).toHaveProperty("disabled", false));

    fireEvent.click(saveButton());
    await screen.findByText(text.saved);
    expect(save).toHaveBeenCalledWith(request({ [TEAM]: REGION }));
  });

  it("o Salvar vem sem region_members (#536): mostra o resultado sem a lista de quem mora na área", async () => {
    const saved = ok();
    if (saved.ok) delete saved.summary.region_members;
    mount(async () => ok(), async () => saved);
    fireEvent.click(screen.getByRole("button", { name: text.preview }));
    await screen.findByRole("list", { name: text.livesInArea });
    await waitFor(() => expect(saveButton()).toHaveProperty("disabled", false));
    fireEvent.click(saveButton());
    await screen.findByText(text.saved);
    expect(screen.queryByRole("list", { name: text.livesInArea })).toBeNull();
  });

  it("escolhas seguidas viram uma prévia só, com a última escolha (debounce, #536)", async () => {
    const preview = vi.fn(async (raw: unknown) => ok((raw as { decisions: Record<string, string> }).decisions[TEAM]));
    mount(preview, vi.fn());
    fireEvent.click(screen.getByRole("button", { name: text.preview }));
    await waitFor(() => expect(saveButton()).toHaveProperty("disabled", false));
    fireEvent.click(screen.getByRole("radio", { name: "Região de teste" }));
    fireEvent.click(screen.getByRole("radio", { name: "São Paulo (estado)" }));
    expect(saveButton()).toHaveProperty("disabled", true);
    await waitFor(() => expect(preview).toHaveBeenLastCalledWith(request({ [TEAM]: STATE })));
    await waitFor(() => expect(saveButton()).toHaveProperty("disabled", false));
    expect(preview).toHaveBeenCalledTimes(2);
  });

  it("a prévia diz, pelo nome, cada equipe que muda de unidade: de onde e para onde (#536)", async () => {
    mount(async () => ok(REGION), vi.fn());
    fireEvent.click(screen.getByRole("button", { name: text.preview }));
    const list = await screen.findByRole("list", { name: text.teamsMoved });
    expect(list.textContent).toBe("Equipe mista: São Paulo (estado) → Região de teste");
  });

  it("prévia recusada não habilita o Salvar", async () => {
    mount(async () => ({ ok: false, error: "failed" }), vi.fn());
    fireEvent.click(screen.getByRole("button", { name: text.preview }));
    await screen.findByText(text.errors.failed);
    expect(saveButton()).toHaveProperty("disabled", true);
  });

  for (const error of ["invalid_decision", "decision_required"] as const) {
    it(`Salvar recusado (${error}): limpa as decisões, refaz a prévia sozinho e avisa que a situação mudou`, async () => {
      const preview = vi.fn(async (raw: unknown) => ok((raw as { decisions: Record<string, string> }).decisions[TEAM]));
      const save = vi.fn(async (): Promise<CoverageResult> => ({ ok: false, error }));
      mount(preview, save);
      fireEvent.click(screen.getByRole("button", { name: text.preview }));
      await waitFor(() => expect(saveButton()).toHaveProperty("disabled", false));
      fireEvent.click(screen.getByRole("radio", { name: "Região de teste" }));
      await waitFor(() => expect(preview).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(saveButton()).toHaveProperty("disabled", false));

      fireEvent.click(saveButton());
      expect(await screen.findByRole("alert")).toHaveProperty("textContent", text.stale);
      await waitFor(() => expect(preview).toHaveBeenCalledTimes(3));
      expect(preview).toHaveBeenLastCalledWith(request({}));
      for (const radio of screen.getAllByRole("radio")) expect(radio).toHaveProperty("checked", false);
    });
  }

  it("outra recusa ao salvar (forbidden) mostra a mensagem dela e também refaz a prévia", async () => {
    const preview = vi.fn(async () => ok(STATE));
    mount(preview, async () => ({ ok: false, error: "forbidden" }));
    fireEvent.click(screen.getByRole("button", { name: text.preview }));
    await waitFor(() => expect(saveButton()).toHaveProperty("disabled", false));
    fireEvent.click(saveButton());
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", text.errors.forbidden);
    await waitFor(() => expect(preview).toHaveBeenCalledTimes(2));
  });
});

describe("RegionCoverageForm: prévia curta (#574)", () => {
  const members = (): CoverageResult => {
    const value = ok();
    if (value.ok)
      value.summary.region_members = [
        { unit: STATE, members: 3 },
        { unit: REGION, members: 1 },
        { unit: NORTH, members: 0 },
        { unit: WEST, members: 5 },
        { unit: EMPTY, members: 0 },
      ];
    return value;
  };

  it("à vista, só esta região, a que perde área (mesmo com zero) e o estado; as outras num <details> fechado, sem zeros", async () => {
    mount(async () => members(), vi.fn());
    fireEvent.click(screen.getByRole("button", { name: text.preview }));
    const list = await screen.findByRole("list", { name: text.livesInArea });
    expect([...list.querySelectorAll("li")].map((item) => item.textContent)).toEqual([
      "São Paulo (estado): 3",
      "Região de teste: 1",
      "Norte: 0",
    ]);
    const others = screen.getByText(text.otherRegions).closest("details");
    expect(others?.open).toBe(false);
    expect([...(others?.querySelectorAll("li") ?? [])].map((item) => item.textContent)).toEqual(["Oeste: 5"]);
    expect(screen.queryByText(/Vazia/)).toBeNull();
  });

  it("a decisão das equipes mistas e o Salvar vêm antes da lista", async () => {
    mount(async () => members(), vi.fn());
    fireEvent.click(screen.getByRole("button", { name: text.preview }));
    const list = await screen.findByRole("list", { name: text.livesInArea });
    const before = (node: Element) => Boolean(node.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(screen.getByRole("group", { name: text.mixedTitle }))).toBe(true);
    expect(before(saveButton())).toBe(true);
  });

  it("ninguém fora do que muda: sem o <details>", async () => {
    const value = ok();
    mount(async () => value, vi.fn());
    fireEvent.click(screen.getByRole("button", { name: text.preview }));
    await screen.findByRole("list", { name: text.livesInArea });
    expect(screen.queryByText(text.otherRegions)).toBeNull();
  });
});
