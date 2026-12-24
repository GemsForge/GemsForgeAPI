import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { cardDefinitions } from "./cardDefinitions";
import { cardSamples } from "./cardSamples";
import { DashboardCard } from "./DashboardCard";

afterEach(cleanup);
const source = [{ name: "Projects", href: "/v/V1", detail: "28 records" }];

describe.each(cardDefinitions.map(({ kind, question, empty }) => ({ kind, question, empty })))(
  "$kind",
  ({ kind, question, empty }) => {
    it.each(["S", "M", "L"] as const)("shows the question, a finding, the card and its source at size %s", (size) => {
      render(
        <DashboardCard kind={kind} question={question} size={size} content={cardSamples[kind]} sources={source} />,
      );
      const card = screen.getByRole("region", { name: question });
      expect(within(card).getByRole("heading", { level: 2, name: question })).toBeInTheDocument();
      expect(within(card).getByText(cardSamples[kind].finding)).toBeInTheDocument();
      expect(card).toHaveTextContent("Source: Projects, 28 records");
      expect(within(card).getByRole("link", { name: "Projects" })).toHaveAttribute("href", "/v/V1");
      // Colour is never the only sign: each status has its icon and its word.
      for (const status of card.querySelectorAll("[data-tone].dash-status")) {
        expect(status.querySelector("svg")).not.toBeNull();
        expect(status.textContent?.trim()).toBeTruthy();
      }
    });

    it("says what an empty card means", () => {
      render(<DashboardCard kind={kind} question={question} size="M" content={null} sources={source} />);
      expect(screen.getByRole("region", { name: question })).toHaveTextContent(empty);
    });
  },
);

describe("DashboardCard", () => {
  it("says how many more records there are than it shows", () => {
    render(<DashboardCard kind="NeedsYou" question="What needs me?" size="S" content={cardSamples.NeedsYou} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("And 1 more")).toBeInTheDocument();
  });

  it("shows one place at a time on a small Matrix, and all of them on a large one", () => {
    const { rerender } = render(
      <DashboardCard kind="Matrix" question="What is on?" size="S" content={cardSamples.Matrix} />,
    );
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Item", "Blog"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Place" }), { target: { value: "Shop" } });
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Item", "Shop"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Place" }), { target: { value: "Blog" } });
    rerender(<DashboardCard kind="Matrix" question="What is on?" size="L" content={cardSamples.Matrix} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Place" }), { target: { value: "" } });
    expect(screen.getAllByRole("columnheader")).toHaveLength(4);
  });

  it("names each meter with its numbers", () => {
    render(<DashboardCard kind="Meter" question="Near a limit?" size="M" content={cardSamples.Meter} />);
    const meter = screen.getByRole("meter", { name: "Groceries" });
    expect(meter).toHaveAttribute("aria-valuenow", "91");
    expect(meter).toHaveAttribute("aria-valuetext", "91%, $455.00 of $500.00");
  });

  it("keeps the events still to come when a day doesn't fit", () => {
    render(<DashboardCard kind="DayTimeline" question="Today?" size="S" content={cardSamples.DayTimeline} />);
    expect(screen.getByText("School run")).toBeInTheDocument();
    expect(screen.getByText("Choir")).toBeInTheDocument();
    expect(screen.queryByText("Morning walk")).not.toBeInTheDocument();
    expect(screen.getByText("And 2 more")).toBeInTheDocument();
  });

  it("refreshes from the Freshness card", () => {
    const refresh = vi.fn();
    render(
      <DashboardCard
        kind="Freshness"
        question="How fresh?"
        size="S"
        content={cardSamples.Freshness}
        onRefresh={refresh}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh now" }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("drops the source and every control in a widget, and keeps the finding for screen readers", () => {
    render(
      <DashboardCard
        kind="Freshness"
        question="How fresh?"
        size="S"
        content={cardSamples.Freshness}
        sources={source}
        onRefresh={() => undefined}
        isWidget
      />,
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText(/Source:/)).not.toBeInTheDocument();
    expect(screen.getByText(cardSamples.Freshness.finding)).toHaveClass("sr-only");
  });

  it("keeps what went wrong when a widget has no room for the whole key", () => {
    render(<DashboardCard kind="StackedBar" question="?" size="S" content={cardSamples.StackedBar} isWidget />);
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.queryByText("Passed")).not.toBeInTheDocument();
  });

  it("shows fewer records in a widget where each one is tall, and says how many are left", () => {
    render(<DashboardCard kind="Countdown" question="?" size="S" content={cardSamples.Countdown} isWidget />);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("And 2 more")).toBeInTheDocument();
  });
});
