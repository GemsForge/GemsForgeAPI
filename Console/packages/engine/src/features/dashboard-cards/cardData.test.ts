import { describe, expect, it } from "vitest";
import type { ViewField, ViewRow } from "../../api";
import { cardContent, meterOf, tileRowContent } from "./cardData";
import { dayText, readMoment, timeText } from "./cardDates";
import { cardDefinition } from "./cardDefinitions";
import { chooseFields } from "./cardSettings";
import { statusTone } from "./cardStatus";
import type { CardBody, CardKind } from "./cardTypes";

const field = (key: string, change: Partial<ViewField> = {}): ViewField => ({
  key,
  name: key,
  type: "Text",
  options: [],
  isMultiSelect: false,
  canFilter: true,
  canSort: true,
  canGroup: false,
  isDate: false,
  isNumber: false,
  isVisible: true,
  ...change,
});
const options = (...values: string[]): ViewField["options"] => values.map((value) => ({ value, color: "gray" }));
const status = field("Status", { type: "Status", canGroup: true });
const number = (key: string, change = {}) => field(key, { type: "Number", isNumber: true, ...change });
const date = (key: string, change = {}) => field(key, { type: "Date", isDate: true, includesTime: true, ...change });

const row = (title: string, fields: Record<string, string | null> = {}): ViewRow => ({
  tableName: "Projects",
  recordID: title,
  title,
  fields: { Name: title, ...fields },
  labels: {},
});
const now = new Date(2026, 11, 18, 14, 15);

/** Builds a card the way the page does: the fields are chosen for it. */
function build<Kind extends Exclude<CardKind, "TileRow">>(
  kind: Kind,
  fields: ViewField[],
  rows: ViewRow[],
  chosen = {},
) {
  const all = [field("Name"), ...fields];
  const { fields: roles, problem } = chooseFields(cardDefinition(kind).roles, chosen, all);
  expect(problem).toBeUndefined();
  const content = cardContent(kind, { fields: all, rows }, roles, now);
  return content && { finding: content.finding, body: content.body as Extract<CardBody, { kind: Kind }> };
}

describe("status words", () => {
  it.each([
    ["Blocked", "bad"],
    ["Past due", "bad"],
    ["At risk", "watch"],
    ["In review", "watch"],
    ["Almost done", "watch"],
    ["Done", "ok"],
    ["To do", "neutral"],
    ["Not started", "neutral"],
    ["Not blocked", "neutral"],
    ["Unblocked", "neutral"],
  ])("reads %s as %s", (word, tone) => expect(statusTone(word)).toBe(tone));

  it("uses the option's own colour for a word it doesn't know", () => {
    expect(statusTone("Kaput", "red")).toBe("bad");
    expect(statusTone("Kaput", "purple")).toBe("neutral");
  });
});

describe("dates", () => {
  it("puts the day first and the time in AM or PM", () => {
    expect(dayText("2026-12-18")).toBe("18 Dec 2026");
    expect(dayText("2026-09-03")).toBe("3 Sep 2026");
    expect(timeText(new Date(2026, 0, 1, 0, 5))).toBe("12:05 AM");
    expect(timeText(new Date(2026, 0, 1, 12, 30))).toBe("12:30 PM");
  });

  it("keeps a day without a time on that day, and refuses one that doesn't exist", () => {
    expect(readMoment("2026-12-18")).toEqual({ day: "2026-12-18", time: null });
    expect(readMoment("2026-02-30")).toBeNull();
    expect(readMoment("soon")).toBeNull();
  });
});

describe("Needs you", () => {
  it("puts blocked records first and leaves out what is done", () => {
    const card = build(
      "NeedsYou",
      [status, field("Reason")],
      [
        row("Write", { Status: "To do" }),
        row("Pay", { Status: "Overdue" }),
        row("Ship", { Status: "Done" }),
        row("Host", { Status: "Blocked", Reason: "Needs a key" }),
        row("Read", { Status: "Waiting" }),
      ],
    );
    expect(card?.body.items.map((item) => item.title)).toEqual(["Host", "Pay", "Read", "Write"]);
    expect(card?.body.items[0]).toMatchObject({ why: "Needs a key", status: { word: "Blocked", tone: "bad" } });
    expect(card?.finding).toBe("4 items need you, and 1 of them is blocked.");
  });

  it("is empty when everything is done", () => {
    expect(build("NeedsYou", [status], [row("Ship", { Status: "Done" })])).toBeNull();
  });
});

describe("Status table", () => {
  it("puts blocked first, keeps the view's order after that and leaves out the title's own column", () => {
    const card = build(
      "StatusTable",
      [status, date("Due", { includesTime: false }), field("Hidden", { isVisible: false })],
      [
        row("A", { Status: "Done", Due: "2026-12-18" }),
        row("B", { Status: "Failed" }),
        row("C", { Status: "Blocked" }),
        row("D", { Status: "Done" }),
      ],
    );
    expect(card?.body.rows.map((item) => item.title)).toEqual(["C", "B", "A", "D"]);
    expect(card?.body.columns).toEqual(["Due"]);
    expect(card?.body.rows[2].cells).toEqual(["18 Dec 2026"]);
    expect(card?.finding).toBe("2 of 4 are stuck, and 2 are done.");
  });
});

describe("Recap", () => {
  it("sorts every record into one of three columns", () => {
    const card = build(
      "Recap",
      [status],
      [row("A", { Status: "Done" }), row("B", { Status: "Blocked" }), row("C", { Status: "To do" }), row("D")],
    );
    expect(card?.body.columns.map((column) => column.items.map((item) => item.title))).toEqual([
      ["A"],
      ["B"],
      ["C", "D"],
    ]);
    expect(card?.finding).toBe("1 done, 1 blocked and 2 follow-ups.");
  });
});

describe("Meter", () => {
  const fields = [number("Used"), number("Limit")];

  it("puts the fullest first and says what is left", () => {
    const card = build("Meter", fields, [
      row("Food", { Used: "40", Limit: "100" }),
      row("Fuel", { Used: "91", Limit: "100" }),
      row("Fun", { Used: "120", Limit: "100" }),
      row("None", { Used: "5" }),
    ]);
    expect(card?.body.meters.map(({ title, percent, left, status: { word } }) => [title, percent, left, word])).toEqual(
      [
        ["Fun", 120, "20 over", "Over the limit"],
        ["Fuel", 91, "9 left", "Near the limit"],
        ["Food", 40, "60 left", "Room left"],
        ["None", null, "", "No limit set"],
      ],
    );
    expect(card?.finding).toBe("2 of 4 are near or past the limit. Fun is fullest, at 120%.");
  });

  it("only says 100% at the limit itself", () => {
    const at = (used: number) => meterOf({ id: "a", title: "A" }, used, 1000).percent;
    expect([at(999), at(1000), at(1001)]).toEqual([99, 100, 101]);
  });

  it("finds the two fields by their names, whichever comes first", () => {
    const { fields: chosen } = chooseFields(cardDefinition("Meter").roles, {}, [number("Budget"), number("Spent")]);
    expect([chosen.usedField?.key, chosen.totalField?.key]).toEqual(["Spent", "Budget"]);
  });
});

describe("Tile row", () => {
  it("shows a real zero, and a dash where there is nothing to add up", () => {
    const card = tileRowContent([
      { id: "1", label: "Open", function: "count", answer: { value: 0, rowCount: 0 } },
      { id: "2", label: "Spent", function: "sum", answer: { value: 0, rowCount: 0 } },
      { id: "3", label: "Done", function: "share", answer: { value: 3, total: 8, rowCount: 8 } },
      { id: "4", label: "Gone", function: "count", answer: null, note: "Its view is gone" },
    ]);
    expect(card?.body).toMatchObject({
      tiles: [{ value: "0" }, { value: null }, { value: "3 of 8" }, { value: null }],
    });
    expect(card?.finding).toBe("Open: 0.");
  });
});

describe("Countdown", () => {
  it("counts days from today, latest due first, without what is done", () => {
    const card = build(
      "Countdown",
      [date("Due"), status],
      [
        row("Far", { Due: "2027-01-18" }),
        row("Late", { Due: "2026-12-16" }),
        row("Today", { Due: "2026-12-18" }),
        row("Paid", { Due: "2026-12-17", Status: "Done" }),
        row("Never"),
      ],
    );
    expect(card?.body.items.map(({ title, count, when }) => [title, count, when])).toEqual([
      ["Late", "2 days late", "16 Dec 2026"],
      ["Today", "Today", "18 Dec 2026"],
      ["Far", "31 days", "18 Jan 2027"],
    ]);
    expect(card?.finding).toBe("1 is overdue, and Today is due today.");
  });
});

describe("Day timeline", () => {
  const at = (hours: number, minutes = 0) => new Date(2026, 11, 18, hours, minutes).toISOString();

  it("shows only today, in order, and says what is next", () => {
    const card = build(
      "DayTimeline",
      [date("Starts")],
      [
        row("Call", { Starts: at(15, 30) }),
        row("Walk", { Starts: at(9) }),
        row("Birthday", { Starts: "2026-12-18" }),
        row("Tomorrow", { Starts: new Date(2026, 11, 19, 9).toISOString() }),
      ],
    );
    expect(card?.body.events.map(({ title, time }) => [title, time])).toEqual([
      ["Walk", "9:00 AM"],
      ["Call", "3:30 PM"],
    ]);
    expect(card?.body.allDay.map((item) => item.title)).toEqual(["Birthday"]);
    expect(card?.finding).toBe("Call is next at 3:30 PM, in 1 hour 15 minutes.");
  });

  it("is empty on a day with nothing", () => {
    expect(build("DayTimeline", [date("Starts")], [row("Old", { Starts: "2026-12-01" })])).toBeNull();
  });
});

describe("Bars", () => {
  const rows = [
    row("A", { Hours: "2", Room: "Hall" }),
    row("B", { Hours: "5", Room: "Loft" }),
    row("C", { Hours: "4", Room: "Hall" }),
    row("D", { Room: "Hall" }),
  ];
  const fields = [number("Hours"), field("Room", { canGroup: true })];

  it("says when every bar is level, instead of naming a highest and a lowest", () => {
    const level = [row("A", { Hours: "2" }), row("B", { Hours: "2" })];
    expect(build("Bars", fields, level)?.finding).toBe("All 2 are level, at 2.");
  });

  it("compares records, highest first, without those that have no number", () => {
    const card = build("Bars", fields, rows);
    expect(card?.body.bars.map(({ title, value }) => [title, value])).toEqual([
      ["B", 5],
      ["C", 4],
      ["A", 2],
    ]);
    expect(card?.finding).toBe("B is highest at 5, and A is lowest at 2.");
  });

  it("adds up or counts the records of each value", () => {
    const sums = build("Bars", fields, rows, { labelField: "Room" });
    expect(sums?.body.bars.map(({ title, value }) => [title, value])).toEqual([
      ["Hall", 6],
      ["Loft", 5],
    ]);
    const counts = build("Bars", fields, rows, { labelField: "Room", valueField: "" });
    expect(counts?.body.bars.map(({ title, value }) => [title, value])).toEqual([
      ["Hall", 3],
      ["Loft", 1],
    ]);
  });
});

describe("Stacked bar", () => {
  it("counts each status, good first, and the reasons behind the rest", () => {
    const card = build(
      "StackedBar",
      [status, field("Reason", { canGroup: true })],
      [
        row("A", { Status: "Passed" }),
        row("B", { Status: "Failed", Reason: "No title" }),
        row("C", { Status: "Passed", Reason: "Not counted" }),
        row("D", { Status: "Failed", Reason: "No title" }),
      ],
    );
    expect(card?.body.segments.map(({ status: { word }, count }) => [word, count])).toEqual([
      ["Passed", 2],
      ["Failed", 2],
    ]);
    expect(card?.body.reasons).toEqual([{ label: "No title", count: 2 }]);
    expect(card?.finding).toBe("2 of 4 pass (50%), and 2 fail.");
  });
});

describe("Matrix", () => {
  it("gives each item one row and each place one column", () => {
    const places = field("Site", {
      type: "Select",
      canGroup: true,
      options: options("Blog", "Shop", "Unused"),
    });
    const card = build(
      "Matrix",
      [places, status],
      [
        row("Search", { Site: "Shop", Status: "On" }),
        { ...row("Search", { Site: "Blog", Status: "Broken" }), recordID: "2" },
        row("Cart", { Site: "Shop", Status: "On" }),
      ],
    );
    expect(card?.body.places).toEqual(["Blog", "Shop"]);
    expect(card?.body.rows.map(({ title, cells }) => [title, cells.map((cell) => cell?.word ?? null)])).toEqual([
      ["Search", ["Broken", "On"]],
      ["Cart", [null, "On"]],
    ]);
    expect(card?.finding).toBe("2 of 3 are on, and 1 needs a look, across 2 places.");
  });
});

describe("Lanes", () => {
  it("places each record on the field's own steps", () => {
    const stage = field("Stage", {
      type: "Select",
      canGroup: true,
      options: options("Plan", "Build", "Ship"),
    });
    const card = build("Lanes", [stage], [row("A", { Stage: "Build" }), row("B", { Stage: "Ship" }), row("C")]);
    expect(card?.body.steps).toEqual(["Plan", "Build", "Ship"]);
    expect(card?.body.rows.map((item) => item.at)).toEqual([1, 2, -1]);
    expect(card?.finding).toBe("1 of 3 has reached the last step, Ship.");
  });
});

describe("Q and A", () => {
  it("links only web addresses and says what has no answer", () => {
    const card = build(
      "QandA",
      [field("Answer"), field("Source", { type: "URL" })],
      [
        row("Why?", { Answer: "Because", Source: "https://example.com/a" }),
        row("When?", { Source: "javascript:alert(1)" }),
      ],
    );
    expect(card?.body.items).toMatchObject([{ answer: "Because", link: "https://example.com/a" }, { answer: null }]);
    expect(card?.body.items[1]).not.toHaveProperty("link");
    expect(card?.finding).toBe("1 of 2 has an answer.");
  });
});

describe("Freshness", () => {
  const edited = field("Edited", { type: "LastEditedTime", isDate: true, includesTime: true });

  it("takes the latest change that has happened", () => {
    const card = build(
      "Freshness",
      [edited],
      [
        row("A", { Edited: new Date(2026, 11, 18, 11, 15).toISOString() }),
        row("B", { Edited: new Date(2026, 11, 1).toISOString() }),
        row("C", { Edited: new Date(2027, 0, 1).toISOString() }),
      ],
    );
    expect(card?.body).toMatchObject({ stamp: "18 Dec 2026, 11:15 AM", status: { word: "Fresh", tone: "ok" } });
    expect(card?.finding).toBe("The last change was 3 hours ago.");
  });

  it("calls old records stale", () => {
    const card = build("Freshness", [edited], [row("A", { Edited: "2026-12-01" })]);
    expect(card?.body.status).toEqual({ word: "Stale", tone: "bad" });
    expect(card?.finding).toBe("The last change was 17 days ago.");
  });
});

describe("choosing fields", () => {
  it("says so when a chosen field is gone, instead of quietly using another", () => {
    const { fields, problem } = chooseFields(cardDefinition("StatusTable").roles, { statusField: "Old" }, [status]);
    expect(fields.statusField).toBeUndefined();
    expect(problem).toContain("is gone");
  });

  it("says what the view is missing", () => {
    expect(chooseFields(cardDefinition("Countdown").roles, {}, [status]).problem).toBe(
      "This card needs a date field, and this view has none.",
    );
  });
});
