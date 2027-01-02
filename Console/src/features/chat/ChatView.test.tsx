import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { api, APIError, type WorkspaceTable } from "@gemsforge/engine/api";
import { AuthProvider } from "@gemsforge/engine/auth/AuthProvider";
import { clearSession, saveSession } from "@gemsforge/engine/auth/session";
import type {
  ChatAgent,
  ChatChange,
  ChatConversation,
  ChatConversationDetail,
  ChatMessage,
  ChatStreamEvent,
} from "@gemsforge/engine/types";
import { AppRoutes } from "../../routes/AppRoutes";

// Made-up chats only (#862).
const time = "2031-03-10T09:05:00Z";
const garden: ChatConversation = {
  conversationID: "garden",
  title: "When do I plant beans?",
  agent: "claude",
  createdAt: time,
  updatedAt: time,
};
const message = (messageID: number, author: ChatMessage["author"], body: string, extra = {}): ChatMessage => ({
  messageID,
  author,
  body,
  files: [],
  sources: [],
  outcome: "complete",
  createdAt: time,
  ...extra,
});
const answer = message(2, "agent", "Plant them in **May**. <b>Not bold</b> ![pic](https://example.com/p.png)", {
  sources: [{ app: "Notion", title: "Garden plan", url: "https://example.com/plan", opened: true }],
});
const ready: ChatAgent = { id: "claude", name: "Claude", state: "ready" };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  clearSession();
});

/** A question whose stream the test writes. */
function stream() {
  const listeners: { event: (event: ChatStreamEvent) => void; end: () => void; fail: (error: Error) => void }[] = [];
  const ask = vi.spyOn(api, "askChat").mockImplementation(
    (_, event) =>
      new Promise<void>((end, fail) => {
        listeners.push({ event, end, fail });
      }),
  );
  return { ask, listeners };
}

function setup(
  path = "/chat",
  agent = ready,
  messages = [message(1, "owner", garden.title), answer],
  waiting?: ChatChange,
) {
  const saved: ChatConversationDetail = { conversation: garden, messages, isAnswering: !!waiting, waiting };
  vi.spyOn(api, "getHealth").mockResolvedValue(true);
  vi.spyOn(api, "listTables").mockResolvedValue([] as WorkspaceTable[]);
  vi.spyOn(api, "getSchemaPageTables").mockResolvedValue({ tables: [], availableTables: [] });
  const agents = vi.spyOn(api, "listChatAgents").mockResolvedValue([agent]);
  vi.spyOn(api, "listChatSkills").mockResolvedValue([
    { name: "garden-diary", description: "Keeps the garden diary." },
    { name: "recipes", description: "" },
  ]);
  const list = vi.spyOn(api, "listChats").mockResolvedValue([garden]);
  const get = vi.spyOn(api, "getChat").mockImplementation(() => Promise.resolve({ ...saved }));
  saveSession({ token: "test-session", expiresAt: "2099-01-01T00:00:00Z" });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <AuthProvider>
          <MemoryRouter initialEntries={[path]}>
            <AppRoutes />
          </MemoryRouter>
        </AuthProvider>
      </TamaguiProvider>
    </QueryClientProvider>,
  );
  return { agents, list, get, saved };
}

const box = () => screen.findByRole("textbox", { name: "Ask Claude" }, { timeout: 4000 });
const type = async (text: string) => {
  const field = await box();
  fireEvent.change(field, { target: { value: text } });
  return field;
};

describe("ChatView", () => {
  it("asks a new question and shows the answer, its app and its source as they come", async () => {
    const { ask, listeners } = stream();
    const { saved } = setup("/chat", ready, []);
    const field = await type("When do I plant beans?");
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    expect(ask).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(ask.mock.calls[0][0]).toEqual({
      conversationID: undefined,
      skill: undefined,
      text: "When do I plant beans?",
    });
    expect(field).toHaveValue("");

    const [{ event, end }] = listeners;
    saved.messages = [message(1, "owner", garden.title)];
    saved.isAnswering = true;
    act(() => {
      event({ type: "started", conversation: garden });
      event({
        type: "apps",
        apps: [
          { name: "Notion", canLook: true },
          { name: "Canva", canLook: false },
        ],
      });
      event({ type: "words", text: "Let me look." });
      event({ type: "startedOver" });
      event({ type: "looking", app: "Notion" });
    });
    expect(await screen.findByRole("heading", { level: 1, name: garden.title })).toBeVisible();
    expect(screen.getAllByText("Looking in Notion…")[0]).toBeVisible();
    expect(screen.queryByText("Let me look.")).toBeNull();
    expect(screen.getByText("Not used here yet")).toBeVisible();
    expect(screen.getByText("1 app")).toBeVisible();

    act(() => {
      event({ type: "source", source: answer.sources[0] });
      event({ type: "words", text: "Plant them in **May**." });
    });
    expect(await screen.findByText("May")).toBeVisible();
    expect(screen.getByRole("link", { name: /Garden plan/ })).toHaveAttribute("href", "https://example.com/plan");

    saved.messages = [message(1, "owner", garden.title), answer];
    saved.isAnswering = false;
    act(() => {
      event({ type: "saved", message: answer });
      end();
    });
    expect(await screen.findByRole("button", { name: "Notion, 1 opened" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByText(garden.title, { selector: ".chat-question" })).toHaveLength(1);
    expect(screen.getByText("Claude answered.")).toBeInTheDocument();
  });

  it("shows an answer's Markdown without running its HTML or loading its pictures", async () => {
    setup("/chat/garden");
    expect(await screen.findByText("May", { selector: "strong" }, { timeout: 4000 })).toBeVisible();
    expect(screen.queryByText("Not bold", { selector: "b" })).toBeNull();
    expect(document.querySelector(".chat-answer img")).toBeNull();
    expect(screen.getByRole("link", { name: "pic" })).toHaveAttribute("rel", "noreferrer");
  });

  it("colors code that names its language, and keeps other code plain", async () => {
    const code = 'const bed = "<b>north</b>";';
    setup("/chat/garden", ready, [
      message(1, "owner", garden.title),
      message(2, "agent", `\`\`\`ts\n${code}\n\`\`\`\n\n\`\`\`\nplain const\n\`\`\``),
    ]);
    expect(await screen.findByText("const", { selector: ".chat-code-keyword" }, { timeout: 4000 })).toBeVisible();
    const [colored, plain] = document.querySelectorAll(".chat-answer pre");
    expect(colored.textContent).toBe(code);
    expect(colored).toHaveAttribute("tabindex", "0");
    expect(colored.querySelector("b")).toBeNull();
    expect(plain.textContent).toBe("plain const");
    expect(plain.querySelector("span")).toBeNull();
  });

  it("opens the sources under the answer where there is no column", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width"),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    setup("/chat/garden");
    const chip = await screen.findByRole("button", { name: "Notion, 1 opened" }, { timeout: 4000 });
    expect(chip).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(chip);
    expect(screen.getByRole("link", { name: /Garden plan/ })).toBeVisible();
    fireEvent.click(chip);
    expect(screen.queryByRole("link", { name: /Garden plan/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All chats" }));
    expect(within(screen.getByRole("navigation", { name: "Past chats" })).getByText(garden.title)).toBeVisible();
  });

  it.each([
    ["missing" as const, "Claude isn't on this Mac yet."],
    ["signedOut" as const, "Claude is signed out."],
  ])("says what to do when Claude is %s, and keeps past chats readable", async (state, words) => {
    const { agents } = setup("/chat/garden", { ...ready, state });
    expect(await screen.findByText(words, undefined, { timeout: 4000 })).toBeVisible();
    expect(screen.getByText("May")).toBeVisible();
    await type("Hello");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    agents.mockResolvedValue([ready]);
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    expect(screen.queryByText(words)).toBeNull();
  });

  it("puts the question back when it couldn't be asked", async () => {
    const { listeners } = stream();
    setup();
    const field = await type("Hello");
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    act(() => listeners[0].fail(new APIError("Three answers are being written already.", 429)));
    expect(await screen.findByText("Three answers are being written already.")).toBeVisible();
    expect(field).toHaveValue("Hello");
  });

  const picture = new File(["bean"], "bean.png", { type: "image/png" });
  const attach = async (...files: File[]) => {
    await box();
    fireEvent.change(screen.getByLabelText("Pictures and PDFs to attach"), { target: { files } });
  };
  const sendButton = () => screen.getByRole("button", { name: "Send" });

  it("sends attached files, also without words, and puts them back when that fails", async () => {
    const { ask, listeners } = stream();
    setup();
    await attach(picture, new File(["a"], "a.docx"));
    expect(await screen.findByRole("button", { name: "Remove bean.png" })).toBeVisible();
    expect(screen.getByText(/a.docx can't be attached/)).toBeVisible();
    fireEvent.paste(await box(), {
      clipboardData: { files: [new File(["%PDF"], "plan.pdf", { type: "application/pdf" })] },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Remove plan.pdf" }));
    expect(screen.queryByText("plan.pdf")).toBeNull();
    await waitFor(() => expect(sendButton()).toBeEnabled());
    fireEvent.click(sendButton());
    expect(ask.mock.calls[0][0]).toEqual({ conversationID: undefined, skill: undefined, text: "", files: [picture] });
    expect(screen.queryByRole("button", { name: "Remove bean.png" })).toBeNull();
    expect(screen.getByRole("button", { name: /^Download.*bean\.png/ })).toBeVisible();
    act(() => listeners[0].fail(new APIError("This file can't be read here.", 415)));
    expect(await screen.findByRole("button", { name: "Remove bean.png" })).toBeVisible();
  });

  it("keeps a message's files within the limits", async () => {
    setup();
    await attach(...Array.from({ length: 6 }, (_, index) => new File(["a"], `${index}.png`, { type: "image/png" })));
    expect(await screen.findByText(/A message can have 5 files/)).toBeVisible();
    expect(screen.getAllByRole("button", { name: /^Remove/ })).toHaveLength(5);
  });

  it("shows a saved question's files", async () => {
    const content = vi.spyOn(api, "getFileContent").mockResolvedValue(new Blob(["bean"], { type: "image/png" }));
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:bean", revokeObjectURL: () => undefined }));
    const files = [
      { fileID: "F1", name: "bean.png", type: "image/png", size: 2048 },
      { fileID: "F2", name: "plan.pdf", type: "application/pdf", size: 3_000_000 },
    ];
    setup("/chat/garden", ready, [message(1, "owner", "What is this?", { files }), answer]);
    const list = await screen.findByRole("list", { name: "Files you attached" }, { timeout: 4000 });
    await waitFor(() => expect(list.querySelector("img")).toHaveAttribute("src", "blob:bean"));
    expect(within(list).getByRole("button", { name: /^Download.*plan\.pdf/ })).toHaveTextContent("2.9 MB");
    expect(content).toHaveBeenCalledTimes(1);
  });

  it("asks a failed question again", async () => {
    const { ask } = stream();
    setup("/chat/garden", ready, [
      message(1, "owner", garden.title),
      message(2, "agent", "", { outcome: "failed", problem: "Claude took too long." }),
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Ask again" }, { timeout: 4000 }));
    expect(ask.mock.calls[0][0]).toEqual({ conversationID: "garden", skill: undefined, text: garden.title });
  });

  const change: ChatChange = {
    id: "c1",
    app: "Notion",
    action: "Create pages",
    summary: "Create pages: Bean diary",
    details: [
      { label: "Title", value: "Bean diary" },
      { label: "Content", value: "Sown today\nBy the fence" },
    ],
  };
  const skillSource = { app: "Skill", title: "garden-diary", opened: true };

  it("uses the chosen skill, shows a change and makes it only when it is allowed", async () => {
    const { ask, listeners } = stream();
    const decide = vi.spyOn(api, "answerChatChange").mockResolvedValue(undefined);
    const { saved } = setup("/chat/garden");
    await screen.findByText("May", undefined, { timeout: 4000 });
    fireEvent.change(await screen.findByRole("combobox", { name: "Skill" }), { target: { value: "garden-diary" } });
    expect(screen.getByText("Keeps the garden diary.")).toBeVisible();
    await type("Start a bean diary");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(ask.mock.calls[0][0]).toEqual({
      conversationID: "garden",
      text: "Start a bean diary",
      skill: "garden-diary",
    });
    const [{ event, end }] = listeners;
    act(() => {
      event({ type: "started", conversation: garden });
      event({ type: "source", source: skillSource });
      event({ type: "asking", change });
    });
    const card = await screen.findByRole("region", { name: "Create pages in Notion?" });
    expect(within(card).getByText(/Sown today/)).toHaveTextContent("Sown today By the fence");
    expect(screen.getByText("with garden-diary")).toBeVisible();
    expect(decide).not.toHaveBeenCalled();
    fireEvent.click(within(card).getByRole("button", { name: "Allow" }));
    expect(decide).toHaveBeenCalledWith("garden", "c1", true);
    const done = {
      app: "Notion",
      title: change.summary,
      url: "https://example.com/b",
      opened: false,
      change: "done" as const,
    };
    act(() => {
      event({ type: "answered", change });
      event({ type: "source", source: done });
    });
    expect(screen.queryByRole("region", { name: "Create pages in Notion?" })).toBeNull();
    expect(screen.getByRole("link", { name: /Create pages: Bean diary/ })).toBeVisible();
    const last = message(4, "agent", "It's ready.", { sources: [skillSource, done] });
    saved.messages = [...saved.messages, message(3, "owner", "Start a bean diary"), last];
    act(() => {
      event({ type: "saved", message: last });
      end();
    });
    expect(await screen.findByText("It's ready.")).toBeVisible();
    expect(screen.getByText("Done in Notion")).toBeVisible();
    // A change isn't a lookup.
    expect(screen.queryByText("Notion, 1 found")).toBeNull();
  });

  it("asks before it reads records, and doesn't call that a change", async () => {
    const reading: ChatChange = {
      id: "r1",
      app: "Gem Life",
      action: "Read records",
      summary: "Read records: Seed box",
      details: [{ label: "Table", value: "Seed box" }],
      isLookup: true,
    };
    const agent = { ...ready, apps: [{ name: "Gem Life", canLook: true }] };
    setup("/chat/garden", agent, [message(1, "owner", "Audit my tables")], reading);
    const card = await screen.findByRole("region", { name: "Read records in Gem Life?" }, { timeout: 4000 });
    expect(within(card).getByText(/records go to Anthropic/)).toBeVisible();
    expect(within(card).getByRole("group", { name: "What would be read" })).toBeVisible();
    expect(screen.getByText(/asks before it reads records or adds a page/)).toBeVisible();
    cleanup();
    const source = { app: "Gem Life", title: reading.summary, opened: false, change: "refused" as const };
    setup("/chat/garden", agent, [message(1, "owner", "Audit"), message(2, "agent", "Done.", { sources: [source] })]);
    expect(await screen.findByText("Not allowed, so nothing was read", undefined, { timeout: 4000 })).toBeVisible();
  });

  it("shows a page to add with its place and text, and links to it once it is made", async () => {
    const adding: ChatChange = {
      id: "p1",
      app: "Gem Life",
      action: "Create page",
      summary: "Create page: Bean diary",
      details: [
        { label: "Title", value: "Bean diary" },
        { label: "Place", value: "Garden" },
        { label: "Text", value: "# Week one\n\n- [ ] Sow" },
      ],
    };
    setup("/chat/garden", ready, [message(1, "owner", "Start a bean diary")], adding);
    const card = await screen.findByRole("region", { name: "Create page in Gem Life?" }, { timeout: 4000 });
    expect(within(card).getByText(/This is everything it would add/)).toBeVisible();
    expect(within(card).getByRole("group", { name: "What would be added" })).toHaveTextContent("# Week one");
    cleanup();
    const sources = [
      { app: "Gem Life", title: "Planting plan", url: "/p/P1", opened: true },
      { app: "Gem Life", title: adding.summary, url: "/p/P2", opened: false, change: "done" as const },
      { app: "Gem Life", title: "Add to page: Peas", opened: false, change: "refused" as const },
    ];
    setup("/chat/garden", ready, [message(1, "owner", "Start"), message(2, "agent", "Ready.", { sources })]);
    const made = await screen.findByRole("link", { name: adding.summary }, { timeout: 4000 });
    expect(made).toHaveAttribute("href", "/p/P2");
    expect(made).not.toHaveAttribute("target");
    expect(screen.getByText("Not allowed, so nothing changed in Gem Life")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Gem Life, 1 opened" }));
    expect(screen.getByRole("link", { name: "Planting plan" })).toHaveAttribute("href", "/p/P1");
  });

  it("shows a waiting change again when the chat is reopened, and says when it is too late", async () => {
    const decide = vi
      .spyOn(api, "answerChatChange")
      .mockRejectedValue(new APIError("This change isn't waiting for an answer any more.", 409));
    setup("/chat/garden", ready, [message(1, "owner", "Start a bean diary")], change);
    fireEvent.click(await screen.findByRole("button", { name: "Don't allow" }, { timeout: 4000 }));
    expect(decide).toHaveBeenCalledWith("garden", "c1", false);
    expect(await screen.findByText("This change isn't waiting for an answer any more.")).toBeVisible();
  });

  it("keeps the last answer's skill until another is chosen", async () => {
    const { ask } = stream();
    setup("/chat/garden", ready, [message(1, "owner", "Hi"), message(2, "agent", "Hello", { sources: [skillSource] })]);
    const picker = await screen.findByRole("combobox", { name: "Skill" }, { timeout: 4000 });
    await waitFor(() => expect(picker).toHaveValue("garden-diary"));
    fireEvent.change(picker, { target: { value: "" } });
    await type("More");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(ask.mock.calls[0][0].skill).toBeUndefined();
  });

  it("stops an answer", async () => {
    stream();
    const stop = vi.spyOn(api, "stopChat").mockResolvedValue(undefined);
    setup("/chat/garden");
    await screen.findByText("May", undefined, { timeout: 4000 });
    await type("And peas?");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop answering" }));
    expect(stop).toHaveBeenCalledWith("garden");
  });

  it("deletes a chat only after a second click", async () => {
    const remove = vi.spyOn(api, "deleteChat").mockResolvedValue(undefined);
    setup("/chat/garden");
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }, { timeout: 4000 }));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole("group", { name: "Delete this chat" })).getByRole("button", { name: "Delete" }),
    );
    expect(await screen.findByText("What would you like to do?")).toBeVisible();
    expect(remove).toHaveBeenCalledWith("garden");
  });

  it("says when the database needs its update", async () => {
    const { list } = setup();
    list.mockRejectedValue(new APIError("This database isn't ready for chats.", 503));
    cleanup();
    vi.spyOn(api, "listChats").mockRejectedValue(new APIError("This database isn't ready for chats.", 503));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
          <AuthProvider>
            <MemoryRouter initialEntries={["/chat"]}>
              <AppRoutes />
            </MemoryRouter>
          </AuthProvider>
        </TamaguiProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Your database needs its update", undefined, { timeout: 4000 })).toBeVisible();
  });
});

describe("askChat", () => {
  it("reads a stream whose lines are split anywhere", async () => {
    const bytes = new TextEncoder().encode('{"type":"words","text":"Café"}\n{"type":"startedOver"}\n');
    const body = new ReadableStream({
      start(controller) {
        for (let at = 0; at < bytes.length; at += 5) controller.enqueue(bytes.slice(at, at + 5));
        controller.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body)));
    const events: ChatStreamEvent[] = [];
    await api.askChat({ text: "Hi" }, (event) => events.push(event));
    expect(events).toEqual([{ type: "words", text: "Café" }, { type: "startedOver" }]);
  });
});
