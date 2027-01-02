import { API_ORIGIN } from "../../notebook-mcp/lib/api.mjs";
import { BridgeError } from "../../notebook-mcp/lib/errors.mjs";
import { createToolRunner } from "../../notebook-mcp/lib/runner.mjs";
import { blocksToMarkdown, markdownToBlocks } from "./markdown.mjs";

const MAX_MARKDOWN = 400_000;
// A page longer than this is cut, and the answer says so.
const MAX_READ = 100_000;

// Checked before any path is built, so a value like "../client-tokens" never reaches the API.
const id = (description) => ({
  type: "string", pattern: "^[A-Za-z0-9-]{1,64}$", patternHint: "an ID from list_spaces, find_pages or create_page", description,
});
const markdown = {
  type: "string",
  maxLength: MAX_MARKDOWN,
  description: "The text, as Markdown: # to ### headings, paragraphs, - and 1. lists (indent to nest), - [ ] to-dos, > quotes, > [!NOTE] callouts, ``` code, | tables | and ---. Inside text: **bold**, *italic*, ~~strike~~, `code` and [links](https://example.com). Pictures aren't added; they become links.",
};
const closed = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });

const READ_ONLY = { readOnlyHint: true, openWorldHint: false };
const ADDS = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const summary = (page) => ({
  id: page.pageID,
  title: page.title,
  spaceID: page.spaceID ?? null,
  parentPageID: page.parentPageID ?? null,
  updatedAt: page.updatedAt ?? null,
  url: `${API_ORIGIN}/app/p/${page.pageID}`,
});

const TOOLS = [
  {
    name: "list_spaces",
    title: "List spaces",
    description: "List the spaces of the owner's Gem Life workspace, such as Home or Learning. Pages belong to a space.",
    inputSchema: closed({}),
    annotations: READ_ONLY,
    async run(api) {
      const { data } = await api.request("GET", "/spaces");
      return { spaces: data.map(({ spaceID, name, parentSpaceID }) => ({ id: spaceID, name, parentSpaceID: parentSpaceID ?? null })) };
    },
  },
  {
    name: "find_pages",
    title: "Find pages",
    description: "Find Gem Life pages by words in their title, by space, or both. Without either, it lists every page. It doesn't search inside pages, and leaves out the pages of table records.",
    inputSchema: closed({
      title: { type: "string", maxLength: 200, description: "Words in the title, in any order. Capitals don't matter." },
      space_id: id("Only pages in this space."),
      limit: { type: "integer", minimum: 1, description: "How many to list at most. 50 when left out." },
    }),
    annotations: READ_ONLY,
    async run(api, { title = "", space_id: spaceID, limit = 50 }) {
      const { data } = await api.request("GET", "/pages", { query: { spaceID } });
      const words = title.toLowerCase().split(/\s+/).filter(Boolean);
      const found = data.filter((page) => words.every((word) => page.title.toLowerCase().includes(word)));
      return { total: found.length, pages: found.slice(0, limit).map(summary) };
    },
  },
  {
    name: "read_page",
    title: "Read a page",
    description: "Read one Gem Life page as Markdown. Pictures, files and tables from the app are named in [brackets].",
    inputSchema: closed({ page_id: id("The page's ID.") }, ["page_id"]),
    annotations: READ_ONLY,
    async run(api, { page_id: pageID }) {
      const page = await api.request("GET", `/pages/${pageID}`);
      const blocks = await api.request("GET", `/pages/${pageID}/blocks`);
      const text = blocksToMarkdown(blocks.data);
      return { page: summary(page.data), markdown: text.slice(0, MAX_READ), ...(text.length > MAX_READ ? { cutAt: MAX_READ, length: text.length } : {}) };
    },
  },
  {
    name: "create_page",
    title: "Create a page",
    description: "Create a new Gem Life page with its text, in a space or under another page. Look with find_pages first, so the owner doesn't get the same page twice. Give the owner the url it returns.",
    inputSchema: closed({
      title: { type: "string", maxLength: 500, description: "The page's title. Don't repeat it as a heading in the text." },
      markdown,
      space_id: id("The space it belongs to. Ask the owner when it isn't clear."),
      parent_page_id: id("The page it goes under, when it isn't a page of its own."),
    }, ["title"]),
    annotations: ADDS,
    async run(api, { title, markdown: text = "", space_id: spaceID, parent_page_id: parentPageID }) {
      const blocks = markdownToBlocks(text);
      const { data } = await api.request("POST", "/pages", {
        body: { title, spaceID, parentPageID, ...(blocks.length ? { blocks } : {}) },
      });
      return { page: summary(data), blocksAdded: blocks.length };
    },
  },
  {
    name: "add_to_page",
    title: "Add to a page",
    description: "Add text at the end of a Gem Life page. What is already on the page stays as it is.",
    inputSchema: closed({ page_id: id("The page's ID."), markdown }, ["page_id", "markdown"]),
    annotations: ADDS,
    async run(api, { page_id: pageID, markdown: text }) {
      const blocks = markdownToBlocks(text);
      if (!blocks.length) throw new BridgeError("There is no text to add.");
      const { data } = await api.request("POST", `/pages/${pageID}/blocks/append`, { body: { blocks } });
      return { pageID, url: `${API_ORIGIN}/app/p/${pageID}`, blocksAdded: data.length };
    },
  },
];

export const createTools = ({ api, log }) => createToolRunner({
  tools: TOOLS,
  api,
  log,
  bridge: "workspace bridge",
  newToken: "Store a new workspace client token in Keychain (Tools/workspace-mcp/README.md).",
});
