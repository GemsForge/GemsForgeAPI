import { describe, expect, it } from "vitest";
import type { ChatSource } from "@gemsforge/engine/types";
import { appSources, chatDay, chatFileName, chatMarkdown, listedSources, ownPage } from "./chatText";

const source = (app: string, title?: string, opened = false, url?: string): ChatSource => ({ app, title, opened, url });

describe("chat words", () => {
  it("names the day", () => {
    const now = new Date(2031, 2, 10, 9);
    expect(chatDay(new Date(2031, 2, 10, 1).toISOString(), now)).toBe("Today");
    expect(chatDay(new Date(2031, 2, 9, 23).toISOString(), now)).toBe("Yesterday");
    expect(chatDay(new Date(2031, 2, 1).toISOString(), now)).toBe("Mar 1");
    expect(chatDay(new Date(2030, 11, 31).toISOString(), now)).toBe("Dec 31, 2030");
  });

  it("counts what was opened, or found, in each app", () => {
    const sources = [
      source("Notion", "Garden", false),
      source("Notion", "Garden plan", true),
      source("Gmail", "Seeds"),
      source("Google Calendar"),
    ];
    expect(appSources(sources).map(({ label }) => label)).toEqual([
      "Notion, 1 opened",
      "Gmail, 1 found",
      "Google Calendar",
    ]);
  });

  it("lists each item once, with what was opened first", () => {
    const url = "https://example.com/plan";
    const list = listedSources([
      source("Notion", "Plan", false, url),
      source("Gmail"),
      source("Notion", "Plan", true, url),
    ]);
    expect(list).toEqual([source("Notion", "Plan", true, url)]);
  });

  it("exports a conversation as Markdown with its sources", () => {
    const conversation = { conversationID: "a", title: "Beans", agent: "claude", createdAt: "", updatedAt: "" };
    const common = { createdAt: "2031-03-10T09:05:00Z", files: [], sources: [], outcome: "complete" as const };
    const acted: ChatSource[] = [
      source("Skill", "garden-diary", true),
      { ...source("Notion", "Create pages: Diary"), change: "done" },
      { ...source("Gmail", "Send message: Hi"), change: "refused" },
    ];
    const text = chatMarkdown(
      {
        conversation,
        isAnswering: false,
        messages: [
          {
            ...common,
            messageID: 1,
            author: "owner",
            body: "When?",
            files: [{ fileID: "f", name: "bean.png", type: "image/png", size: 9 }],
          },
          {
            ...common,
            messageID: 2,
            author: "agent",
            body: "In **May**.",
            outcome: "stopped",
            sources: [
              source("Notion", "Plan [draft]", true, "https://example.com/p"),
              source("Gmail", "Seeds"),
              source("Gem Life", "Beds", true, "/p/P1"),
              ...acted,
            ],
          },
        ],
      },
      "Claude",
    );
    expect(text).toBe(
      "# Beans\n\n## You, 2031-03-10 09:05 UTC\n\nWhen?\n\nAttached: bean.png\n\n## Claude, 2031-03-10 09:05 UTC\n\n_With the skill garden-diary._\n\nIn **May**.\n\n" +
        "_Stopped before it was finished._\n\nChanges:\n\n- Create pages: Diary (Done in Notion)\n" +
        "- Send message: Hi (Not allowed, so nothing changed in Gmail)\n\nLooked at:\n\n- Notion: [Plan \\[draft\\]](https://example.com/p)\n- Gem Life: Beds\n- Gmail: Seeds\n",
    );
  });

  it("opens only Gem Life's own pages inside the app", () => {
    expect(ownPage(source("Gem Life", "Plan", true, "/p/P-1"))).toBe("/p/P-1");
    expect(ownPage(source("Notion", "Plan", true, "/p/P-1"))).toBeUndefined();
    expect(ownPage(source("Gem Life", "Plan", true, "/p/../settings"))).toBeUndefined();
    expect(ownPage(source("Gem Life", "Plan", true, "https://example.com/p/1"))).toBeUndefined();
  });

  it("names the file after the chat", () => {
    expect(chatFileName("When do I plant beans?")).toBe("when-do-i-plant-beans.md");
    expect(chatFileName("???")).toBe("chat.md");
  });
});
