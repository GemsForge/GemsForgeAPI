import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import {
  ArrowUp,
  CalendarDays,
  ExternalLink,
  Eye,
  FileText,
  Mail,
  NotebookText,
  Plug,
  Sparkles,
  Square,
} from "lucide-react";
import { GemButton } from "@gemsforge/ui-tamagui";
import type { LiveAnswer } from "@gemsforge/engine/data/chatQueries";
import type { ChatMessage, ChatSource } from "@gemsforge/engine/types";
import { appSources, listedSources } from "./chatText";
import { Markdown } from "./Markdown";

export function AppIcon({ app }: { app: string }) {
  const Icon =
    app === "Notion"
      ? NotebookText
      : app === "Gmail"
        ? Mail
        : app === "Google Calendar"
          ? CalendarDays
          : app.startsWith("Google ")
            ? FileText
            : Plug;
  return <Icon size={16} aria-hidden />;
}

/** The items an answer looked at. */
export function SourceList({ sources }: { sources: readonly ChatSource[] }) {
  const items = listedSources(sources);
  if (items.length === 0) return <p className="chat-note">It looked, but found nothing with a name.</p>;
  return (
    <ul className="chat-rows">
      {items.map(({ app, title, url, opened }) => (
        <li key={url ?? `${app} ${title}`}>
          <AppIcon app={app} />
          <span>
            {url ? (
              <a href={url} target="_blank" rel="noreferrer">
                {title}
                <ExternalLink size={14} aria-hidden />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            ) : (
              <strong>{title}</strong>
            )}
            <small>
              {app}, {opened ? "opened" : "found"}
            </small>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Answer({ agent, children }: { agent: string; children: ReactNode }) {
  return (
    <div className="chat-answer">
      <h2 className="chat-agent">
        <span aria-hidden>
          <Sparkles size={16} />
        </span>
        {agent}
      </h2>
      {children}
    </div>
  );
}

/** Which apps an answer looked in. Each one shows what was found there. */
function LookedIn({
  sources,
  isShown,
  onShow,
  inline,
}: {
  sources: readonly ChatSource[];
  isShown: boolean;
  onShow: () => void;
  /** Without a column beside the conversation, the list opens below the answer. */
  inline: boolean;
}) {
  const id = useId();
  const apps = appSources(sources);
  if (apps.length === 0) return null;
  const isOpen = inline && isShown;
  return (
    <>
      <div className="chat-looked">
        <span>Looked in</span>
        {apps.map(({ app, label }) => (
          <button
            key={app}
            type="button"
            className="chat-chip"
            {...(inline
              ? { "aria-expanded": isShown, "aria-controls": isShown ? id : undefined }
              : { "aria-pressed": isShown })}
            onClick={onShow}
          >
            <AppIcon app={app} /> {label}
          </button>
        ))}
      </div>
      {isOpen ? (
        <div id={id}>
          <SourceList sources={sources} />
        </div>
      ) : null}
    </>
  );
}

export interface ConversationProps {
  agent: string;
  messages: readonly ChatMessage[];
  /** The answer being written, when this page is listening to it. */
  live?: LiveAnswer;
  /** True also when an answer is being written that this page isn't listening to. */
  isAnswering: boolean;
  /** The answer whose sources are shown, by its message. */
  shownSources?: number;
  onShowSources: (messageID: number) => void;
  /** Shows sources below their answer instead of in a column. */
  inlineSources: boolean;
  onAskAgain: (question: string) => void;
  canAsk: boolean;
}

/** The questions and answers of one chat. It doesn't know which page it is on, so a side panel can show it too. */
export function Conversation({
  agent,
  messages,
  live,
  isAnswering,
  shownSources,
  onShowSources,
  inlineSources,
  onAskAgain,
  canAsk,
}: ConversationProps) {
  const last = messages.at(-1);
  // The saved messages can already have the question that is being answered.
  const isQuestionSaved = last?.author === "owner" && last.body === live?.question;
  const isUnanswered = last?.author === "owner" && !live && !isAnswering;
  const scroller = useRef<HTMLDivElement>(null);
  const isAtEnd = useRef(true);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (box && isAtEnd.current) box.scrollTop = box.scrollHeight;
  }, [messages, live]);

  const progress = live?.looking ? `Looking in ${live.looking}…` : `${agent} is answering…`;
  return (
    <div
      ref={scroller}
      className="chat-messages"
      // It scrolls, so the keyboard has to reach it.
      tabIndex={0}
      role="group"
      aria-label="Messages"
      onScroll={({ currentTarget: box }) => {
        isAtEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
      }}
    >
      {messages.map((message, index) =>
        message.author === "owner" ? (
          <p key={message.messageID} className="chat-question">
            <span className="sr-only">You: </span>
            {message.body}
          </p>
        ) : (
          <Answer key={message.messageID} agent={agent}>
            {message.body ? <Markdown text={message.body} /> : null}
            {message.outcome === "stopped" ? <p className="chat-note">You stopped this answer.</p> : null}
            {message.problem ? <p className="chat-problem">{message.problem}</p> : null}
            {message.outcome === "failed" && index === messages.length - 1 && !isAnswering && !live ? (
              <GemButton
                tone="secondary"
                disabled={!canAsk}
                onClick={() => onAskAgain(messages[index - 1]?.body ?? "")}
                alignSelf="flex-start"
              >
                Ask again
              </GemButton>
            ) : null}
            <LookedIn
              sources={message.sources}
              isShown={shownSources === message.messageID}
              onShow={() => onShowSources(message.messageID)}
              inline={inlineSources}
            />
          </Answer>
        ),
      )}
      {live && !isQuestionSaved ? (
        <p className="chat-question">
          <span className="sr-only">You: </span>
          {live.question}
        </p>
      ) : null}
      {live || isAnswering ? (
        <Answer agent={agent}>
          {live?.words ? <Markdown text={live.words} /> : null}
          {!live?.words || live.looking ? <p className="chat-note">{progress}</p> : null}
        </Answer>
      ) : null}
      {isUnanswered ? (
        <div className="chat-answer">
          <p className="chat-note">This question has no answer. Gem Life may have closed while it was being written.</p>
        </div>
      ) : null}
      {/* Says the steps, not every word as it arrives. */}
      <p className="sr-only" role="status">
        {live || isAnswering ? progress : last?.author === "agent" ? `${agent} answered.` : ""}
      </p>
    </div>
  );
}

export function Composer({
  agent,
  apps,
  text,
  onText,
  onSend,
  onStop,
  isAnswering,
  canAsk,
}: {
  agent: string;
  /** How many connected apps it can look in. Undefined until it has said. */
  apps?: number;
  text: string;
  onText: (text: string) => void;
  onSend: () => void;
  /** Undefined until the answer can be stopped. */
  onStop?: () => void;
  isAnswering: boolean;
  canAsk: boolean;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const noteID = useId();
  useEffect(() => {
    const box = field.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  }, [text]);
  const send = () => {
    if (canAsk && !isAnswering && text.trim()) onSend();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // Enter also ends a word in some languages' keyboards.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };
  return (
    <form
      className="chat-composer"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <div className="chat-composer-box">
        <textarea
          ref={field}
          id={composerID}
          rows={1}
          aria-label={`Ask ${agent}`}
          aria-describedby={noteID}
          placeholder={`Ask ${agent} anything`}
          value={text}
          maxLength={20_000}
          onChange={(event) => onText(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="chat-composer-row">
          <span className="chat-tag">
            <Sparkles size={15} aria-hidden /> {agent}
          </span>
          {apps ? (
            <span className="chat-tag">
              <Plug size={15} aria-hidden /> {apps} {apps === 1 ? "app" : "apps"}
            </span>
          ) : null}
          <span className="chat-can">
            <Eye size={15} aria-hidden />
            <span className="chat-can-full">Can look, can&apos;t change</span>
            <span className="chat-can-short">Read only</span>
          </span>
          {isAnswering ? (
            <button type="button" className="chat-send" aria-label="Stop answering" disabled={!onStop} onClick={onStop}>
              <Square size={16} aria-hidden />
            </button>
          ) : (
            <button type="submit" className="chat-send" aria-label="Send" disabled={!canAsk || !text.trim()}>
              <ArrowUp size={20} aria-hidden />
            </button>
          )}
        </div>
      </div>
      <p id={noteID} className="chat-note">
        Your messages, and what {agent} reads to answer them, go to{" "}
        {agent === "Claude" ? "Anthropic" : `${agent}'s maker`}.
      </p>
    </form>
  );
}

export const composerID = "chat-composer";
