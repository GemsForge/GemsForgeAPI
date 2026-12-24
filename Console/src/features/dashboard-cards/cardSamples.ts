import type { CardContent, CardKind, CardStatus } from "./cardTypes";

const blocked: CardStatus = { word: "Blocked", tone: "bad" };
const waiting: CardStatus = { word: "Waiting", tone: "watch" };
const open: CardStatus = { word: "To do", tone: "neutral" };
const done: CardStatus = { word: "Done", tone: "ok" };
const on: CardStatus = { word: "On", tone: "ok" };
const off: CardStatus = { word: "Off", tone: "neutral" };
const broken: CardStatus = { word: "Broken", tone: "bad" };

/** Made-up contents for each card, for the demo page (`/cards-demo.html`) and the tests. */
export const cardSamples: Record<CardKind, CardContent> = {
  NeedsYou: {
    finding: "4 items need you, and 1 of them is blocked.",
    body: {
      kind: "NeedsYou",
      items: [
        { id: "1", title: "Renew the domain", why: "The card on file has expired", status: blocked },
        { id: "2", title: "Choose the paint", why: "Two samples are on the wall", status: waiting },
        { id: "3", title: "Book the boiler service", status: open },
        { id: "4", title: "Reply to the school", status: open },
      ],
    },
  },
  StatusTable: {
    finding: "1 of 4 is stuck, and 1 is done.",
    body: {
      kind: "StatusTable",
      columns: ["Due", "Room"],
      rows: [
        { id: "1", title: "Fix the gate", status: blocked, cells: ["19 Dec 2026", "Garden"] },
        { id: "2", title: "Order curtain rails", status: waiting, cells: ["2 Jan 2027", "Kitchen"] },
        { id: "3", title: "Label the fuse box", status: open, cells: ["—", "Hall"] },
        { id: "4", title: "Clean the gutters", status: done, cells: ["18 Dec 2026", "Roof"] },
      ],
    },
  },
  TileRow: {
    finding: "Open projects: 12.",
    body: {
      kind: "TileRow",
      tiles: [
        { id: "1", label: "Open projects", value: "12" },
        { id: "2", label: "Spent", value: "$3,204.50" },
        { id: "3", label: "Finished", value: "8 of 28" },
        { id: "4", label: "Trips", value: null, note: "Its view is gone" },
      ],
    },
  },
  Meter: {
    finding: "2 of 3 are near or past the limit. Eating out is fullest, at 120%.",
    body: {
      kind: "Meter",
      meters: [
        {
          id: "1",
          title: "Eating out",
          percent: 120,
          used: "$240.00",
          total: "$200.00",
          left: "$40.00 over",
          status: { word: "Over the limit", tone: "bad" },
        },
        {
          id: "2",
          title: "Groceries",
          percent: 91,
          used: "$455.00",
          total: "$500.00",
          left: "$45.00 left",
          status: { word: "Near the limit", tone: "watch" },
        },
        {
          id: "3",
          title: "Travel",
          percent: 30,
          used: "$45.00",
          total: "$150.00",
          left: "$105.00 left",
          status: { word: "Room left", tone: "ok" },
        },
      ],
    },
  },
  Recap: {
    finding: "2 done, 1 blocked and 2 follow-ups.",
    body: {
      kind: "Recap",
      columns: [
        {
          status: done,
          items: [
            { id: "1", title: "Clean the gutters" },
            { id: "2", title: "Bleed the radiators" },
          ],
        },
        { status: blocked, items: [{ id: "3", title: "Fix the gate" }] },
        {
          status: { word: "Follow-ups", tone: "watch" },
          items: [
            { id: "4", title: "Order curtain rails" },
            { id: "5", title: "Label the fuse box" },
          ],
        },
      ],
    },
  },
  Countdown: {
    finding: "1 is overdue, and Library books is due today.",
    body: {
      kind: "Countdown",
      items: [
        {
          id: "1",
          title: "Car tax",
          count: "2 days late",
          when: "16 Dec 2026",
          status: { word: "Overdue", tone: "bad" },
        },
        {
          id: "2",
          title: "Library books",
          count: "Today",
          when: "18 Dec 2026",
          status: { word: "Due today", tone: "watch" },
        },
        {
          id: "3",
          title: "Passport",
          count: "31 days",
          when: "18 Jan 2027",
          status: { word: "Later", tone: "neutral" },
        },
      ],
    },
  },
  DayTimeline: {
    finding: "School run is next at 3:30 PM, in 1 hour 15 minutes, with 1 more after it.",
    body: {
      kind: "DayTimeline",
      now: 855,
      nowText: "2:15 PM",
      allDay: [{ id: "0", title: "Bin day" }],
      events: [
        { id: "1", title: "Morning walk", minutes: 480, time: "8:00 AM" },
        { id: "2", title: "Dentist", minutes: 690, time: "11:30 AM" },
        { id: "3", title: "School run", minutes: 930, time: "3:30 PM" },
        { id: "4", title: "Choir", minutes: 1140, time: "7:00 PM" },
      ],
    },
  },
  Bars: {
    finding: "Kitchen is highest at 32, and Hall is lowest at 4.",
    body: {
      kind: "Bars",
      bars: [
        { id: "1", title: "Kitchen", value: 32, text: "32" },
        { id: "2", title: "Garden", value: 18, text: "18" },
        { id: "3", title: "Loft", value: 9, text: "9" },
        { id: "4", title: "Hall", value: 4, text: "4" },
      ],
    },
  },
  StackedBar: {
    finding: "18 of 25 pass (72%), and 4 fail.",
    body: {
      kind: "StackedBar",
      segments: [
        { status: { word: "Passed", tone: "ok" }, count: 18 },
        { status: { word: "Not checked", tone: "neutral" }, count: 1 },
        { status: { word: "Weak", tone: "watch" }, count: 2 },
        { status: { word: "Failed", tone: "bad" }, count: 4 },
      ],
      reasons: [
        { label: "No title", count: 3 },
        { label: "Out of date", count: 2 },
      ],
    },
  },
  Matrix: {
    finding: "4 of 6 are on, and 1 needs a look, across 3 places.",
    body: {
      kind: "Matrix",
      places: ["Blog", "Shop", "Studio"],
      rows: [
        { id: "1", title: "Search", cells: [on, broken, on] },
        { id: "2", title: "Backups", cells: [on, on, null] },
        { id: "3", title: "Comments", cells: [off, null, null] },
      ],
    },
  },
  Lanes: {
    finding: "1 of 3 has reached the last step, Hung.",
    body: {
      kind: "Lanes",
      steps: ["Measured", "Ordered", "Delivered", "Hung"],
      rows: [
        { id: "1", title: "Kitchen blind", at: 3 },
        { id: "2", title: "Loft curtains", at: 1 },
        { id: "3", title: "Hall mirror", at: -1 },
      ],
    },
  },
  QandA: {
    finding: "2 of 3 have answers.",
    body: {
      kind: "QandA",
      items: [
        { id: "1", title: "When does the lease end?", answer: "31 Aug 2027", link: "https://example.com/lease" },
        { id: "2", title: "Who services the boiler?", answer: "The same firm as last year" },
        { id: "3", title: "Is the loft insured?", answer: null },
      ],
    },
  },
  Freshness: {
    finding: "The last change was 3 hours ago.",
    body: {
      kind: "Freshness",
      stamp: "18 Dec 2026, 11:15 AM",
      age: "3 hours ago",
      status: { word: "Fresh", tone: "ok" },
    },
  },
};
