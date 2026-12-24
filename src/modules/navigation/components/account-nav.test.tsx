// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { instance } from "@config/instance";
import { visibleTabs } from "../domain/tabs";
import { AccountNav } from "./account-nav";

vi.mock("next/navigation", () => ({ usePathname: () => "/inicio", useSearchParams: () => new URLSearchParams() }));

const tabs = visibleTabs({ hasCoordination: true, hasMessages: true });
const labels = { nav: "Áreas", tabs: instance.auth.navTabs, short: instance.auth.navTabsShort };

/** O jsdom não mede nada: as larguras da linha são postas à mão. */
function measure(scrollWidth: number, scrollLeft = 0) {
  const row = screen.getByRole("navigation", { name: "Áreas" }).querySelector("ul")!;
  Object.defineProperties(row, {
    clientWidth: { configurable: true, value: 340 },
    scrollWidth: { configurable: true, value: scrollWidth },
    scrollLeft: { configurable: true, writable: true, value: scrollLeft },
  });
  act(() => void row.dispatchEvent(new Event("scroll")));
}

const arrows = () => ["tabs-more-left", "tabs-more-right"].map((id) => screen.queryByTestId(id) !== null);

describe("menu principal no celular (#837)", () => {
  afterEach(cleanup);

  it("quem coordena tem rótulo curto para a Coordenação", () => {
    expect(instance.auth.navTabsShort.coordination).toBe("Coord");
  });

  it("sem aba escondida, não há seta", () => {
    render(<AccountNav tabs={tabs} labels={labels} />);
    measure(340);
    expect(arrows()).toEqual([false, false]);
  });

  it("com aba escondida, a seta aponta para o lado onde há mais", () => {
    render(<AccountNav tabs={tabs} labels={labels} />);
    measure(400);
    expect(arrows()).toEqual([false, true]);
    measure(400, 30);
    expect(arrows()).toEqual([true, true]);
    measure(400, 60);
    expect(arrows()).toEqual([true, false]);
    expect(screen.getByTestId("tabs-more-left").getAttribute("aria-hidden")).toBe("true");
  });

  it("o contador de um algarismo é redondo, não um oval em pé", () => {
    const counter = { tab: "messages", field: "count", count: 3, one: "nova", many: "novas", arrived: "Chegaram" } as const;
    render(<AccountNav tabs={tabs} labels={labels} counters={[counter]} />);
    expect(screen.getByTestId("tab-messages-count").classList).toContain("min-w-4");
    expect(screen.getByTestId("tab-messages-count").classList).toContain("text-center");
  });
});
