import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { addMonths, isDay, monthWeeks, startOfWeek } from "./calendarDays";
import { RecordBoard, RecordCalendar, RecordTimeline, timelineRows, type LayoutRecord } from "./layouts";

const record = (id: string, day?: string, source?: string): LayoutRecord => ({
  id,
  title: `Record ${id}`,
  href: `/records/${id}`,
  day,
  source,
});

describe("calendar days", () => {
  it("knows real days, months and weeks", () => {
    expect([isDay("2028-02-29"), isDay("2026-02-29"), isDay("soon"), isDay(null)]).toEqual([true, false, false, false]);
    expect(addMonths("2026-12-31", 2)).toBe("2027-02-01");
    expect(startOfWeek("2026-12-23")).toBe("2026-12-20");
    const weeks = monthWeeks("2026-12-23");
    expect([weeks[0], weeks.at(-1), weeks.length]).toEqual(["2026-11-29", "2027-01-02", 35]);
  });
});

describe("RecordBoard", () => {
  it("counts every record, opens one, and offers the rest of a column", () => {
    const onOpen = vi.fn();
    const onShowMore = vi.fn();
    render(
      <RecordBoard
        label="Plans"
        columns={[
          { id: "To do", label: "To do", total: 3, records: [record("a", undefined, "Trips")] },
          { id: "", label: "No status", total: 0, records: [] },
        ]}
        onOpen={onOpen}
        onShowMore={onShowMore}
      />,
    );
    const column = within(screen.getByRole("region", { name: "To do, 3" }));
    const link = column.getByRole("link", { name: "Record a, Trips" });
    expect(link).toHaveAttribute("href", "/records/a");
    fireEvent.click(link, { metaKey: true });
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(link);
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
    fireEvent.click(column.getByRole("button", { name: "Show more in To do" }));
    expect(onShowMore).toHaveBeenCalledWith("To do");
    expect(within(screen.getByRole("region", { name: "No status, 0" })).queryByRole("button")).toBeNull();
  });
});

describe("RecordCalendar", () => {
  it("puts each record on its day and marks today", () => {
    render(
      <RecordCalendar
        label="December"
        month="2026-12-01"
        today="2026-12-23"
        records={[record("a", "2026-12-24"), record("b", "2026-12-24"), record("c")]}
        onOpen={vi.fn()}
      />,
    );
    const day = screen.getByText(/December 24/).closest("li")!;
    expect(
      within(day)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Record a", "Record b"]);
    expect(screen.queryByText("Record c")).toBeNull();
    expect(screen.getByText(/December 23/).closest("li")).toHaveAttribute("aria-current", "date");
  });
});

describe("RecordTimeline", () => {
  it("stacks names that would overlap and keeps the last ones inside the grid", () => {
    const rows = timelineRows(
      [record("late", "2026-12-28"), record("b", "2026-12-21"), record("a", "2026-12-20"), record("out", "2027-02-01")],
      "2026-12-20",
      9,
    );
    expect(rows.map(({ record: { id }, column, row, isPulledLeft }) => [id, column, row, isPulledLeft])).toEqual([
      ["a", 1, 1, false],
      ["b", 2, 2, false],
      ["late", 6, 1, true],
    ]);
  });

  it("names each lane and dates each record", () => {
    render(
      <RecordTimeline
        label="Plans"
        start="2026-12-20"
        days={28}
        today="2026-12-23"
        lanes={[{ id: "Done", label: "Done", records: [record("a", "2026-12-25")] }]}
        onOpen={vi.fn()}
      />,
    );
    const lane = screen.getByRole("region", { name: "Done" });
    expect(lane.querySelector("time")).toHaveAttribute("datetime", "2026-12-25");
  });
});
