import type { ChatChange, ChatConversationDetail, ChatMessage, ChatSource } from "@gemsforge/engine/types";

/** "Today", "Yesterday", or the day such as "Mar 8", with its year when that isn't this one. */
export function chatDay(time: string, now = new Date()) {
  const day = new Date(time);
  const start = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const age = Math.round((start(now) - start(day)) / 86_400_000);
  if (age === 0) return "Today";
  if (age === 1) return "Yesterday";
  return day.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(day.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** How the API names the skill among an answer's sources. */
const skillApp = "Skill";

/** The skill an answer used. */
export const usedSkill = (sources: readonly ChatSource[]) => sources.find(({ app }) => app === skillApp)?.title;

/** The changes an answer asked to make, in order. */
export const askedChanges = (sources: readonly ChatSource[]) => sources.filter(({ change }) => change);

/** How the API names Gem Life itself among an answer's sources. */
export const ownApp = "Gem Life";

/** Where a page of Gem Life itself opens, or undefined for anything else (#869). */
export const ownPage = ({ app, url }: ChatSource) =>
  app === ownApp && url && /^\/p\/[A-Za-z0-9-]+$/.test(url) ? url : undefined;

/** How the record of a refused question about records starts. Everything else the agent asks for is a change. */
const readingRecords = "Read records";

/** The company that gets what an agent reads. */
export const agentMaker = (agent: string) => (agent === "Claude" ? "Anthropic" : `${agent}'s maker`);

const isLookup = ({ app, change }: ChatSource) => app !== skillApp && !change;

/** What became of a change, for the owner. */
export function changeResult({ app, title, change }: ChatSource) {
  switch (change) {
    case "done":
      return `Done in ${app}`;
    case "refused":
      return app === ownApp && title?.startsWith(readingRecords)
        ? "Not allowed, so nothing was read"
        : `Not allowed, so nothing changed in ${app}`;
    case "failed":
      return `${app} couldn't do it`;
    default:
      return `Allowed, but the answer ended first. Check ${app}`;
  }
}

/** The question above a change, such as "Create event in Google Calendar?" */
export const changeQuestion = ({ action, app }: ChatChange) => `${action} in ${app}?`;

export type AppSources = { app: string; label: string };

/** What an answer looked at in each app, such as "Notion, 2 opened" or "Gmail, 3 found". */
export function appSources(all: readonly ChatSource[]): AppSources[] {
  const sources = all.filter(isLookup);
  return [...new Set(sources.map(({ app }) => app))].map((app) => {
    const named = sources.filter((source) => source.app === app && source.title);
    const opened = named.filter((source) => source.opened).length;
    return {
      app,
      label: opened > 0 ? `${app}, ${opened} opened` : named.length > 0 ? `${app}, ${named.length} found` : app,
    };
  });
}

/** Each item once, what was opened first. */
export function listedSources(sources: readonly ChatSource[]) {
  const sorted = sources.filter(isLookup).sort((left, right) => Number(right.opened) - Number(left.opened));
  const key = ({ app, title, url }: ChatSource) => url ?? `${app} ${title}`;
  return sorted.filter(
    (source, index) => source.title && sorted.findIndex((other) => key(other) === key(source)) === index,
  );
}

const speaker = (message: ChatMessage, agent: string) => (message.author === "owner" ? "You" : agent);

/** A page of Gem Life has no address outside the app, so its name stands alone. */
const markdownLink = ({ title, url }: ChatSource) =>
  url?.startsWith("https://") ? `[${title?.replace(/([[\]\\])/g, "\\$1")}](${url})` : title;

/** The whole conversation as a Markdown file, with each answer's sources. */
export function chatMarkdown({ conversation, messages }: ChatConversationDetail, agent: string) {
  const parts = messages.map((message) => {
    const sources = listedSources(message.sources).map((source) => `- ${source.app}: ${markdownLink(source)}`);
    const changes = askedChanges(message.sources).map(
      (source) => `- ${markdownLink(source)} (${changeResult(source)})`,
    );
    const skill = usedSkill(message.sources);
    return [
      `## ${speaker(message, agent)}, ${message.createdAt.slice(0, 16).replace("T", " ")} UTC`,
      skill ? `_With the skill ${skill}._` : "",
      message.body,
      message.files.length > 0 ? `Attached: ${message.files.map(({ name }) => name).join(", ")}` : "",
      message.outcome === "stopped" ? "_Stopped before it was finished._" : "",
      message.problem ? `_${message.problem}_` : "",
      changes.length > 0 ? `Changes:\n\n${changes.join("\n")}` : "",
      sources.length > 0 ? `Looked at:\n\n${sources.join("\n")}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  });
  return `${[`# ${conversation.title}`, ...parts].join("\n\n")}\n`;
}

/** A file name from a title, such as `garden-plan.md`. */
export const chatFileName = (title: string) =>
  `${
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "chat"
  }.md`;
