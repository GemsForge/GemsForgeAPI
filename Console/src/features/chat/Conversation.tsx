import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  ArrowUp,
  CalendarDays,
  Check,
  CircleHelp,
  ExternalLink,
  Hand,
  FileText,
  Mail,
  NotebookText,
  Paperclip,
  Plug,
  Sparkles,
  Square,
  Table2,
  WandSparkles,
  X,
} from "lucide-react";
import { Link } from "react-router-dom";
import { GemButton } from "@gemsforge/ui-tamagui";
import type { LiveAnswer } from "@gemsforge/engine/data/chatQueries";
import type { ChatChange, ChatFile, ChatMessage, ChatSkill, ChatSource } from "@gemsforge/engine/types";
import {
  agentMaker,
  appSources,
  askedChanges,
  changeQuestion,
  changeResult,
  listedSources,
  ownApp,
  ownPage,
  usedSkill,
} from "./chatText";
import { acceptedFiles } from "./chatFiles";
import { AttachedFiles, QuestionFiles } from "./FileChips";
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
            : app === ownApp
              ? Table2
              : Plug;
  return <Icon size={16} aria-hidden />;
}

/** An item's name. A page of Gem Life opens here, and anything else in a new tab. */
function SourceTitle({ source }: { source: ChatSource }) {
  const page = ownPage(source);
  if (page) return <Link to={page}>{source.title}</Link>;
  if (!source.url) return <strong>{source.title}</strong>;
  return (
    <a href={source.url} target="_blank" rel="noreferrer">
      {source.title}
      <ExternalLink size={14} aria-hidden />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

/** The items an answer looked at. */
export function SourceList({ sources }: { sources: readonly ChatSource[] }) {
  const items = listedSources(sources);
  if (items.length === 0) return <p className="chat-note">It looked, but found nothing with a name.</p>;
  return (
    <ul className="chat-rows">
      {items.map((source) => (
        <li key={source.url ?? `${source.app} ${source.title}`}>
          <AppIcon app={source.app} />
          <span>
            <SourceTitle source={source} />
            <small>
              {source.app}, {source.opened ? "opened" : "found"}
            </small>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** What an answer changed, what the owner refused and what failed. */
function ChangeList({ sources }: { sources: readonly ChatSource[] }) {
  const changes = askedChanges(sources);
  if (changes.length === 0) return null;
  return (
    <ul className="chat-rows chat-changes" aria-label="Changes">
      {changes.map((source, index) => (
        <li key={index}>
          {source.change === "done" ? (
            <Check size={16} aria-hidden />
          ) : source.change === "unknown" ? (
            <CircleHelp size={16} aria-hidden />
          ) : (
            <X size={16} aria-hidden />
          )}
          <span>
            <SourceTitle source={source} />
            <small>{changeResult(source)}</small>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A change the agent wants to make, with everything in it. It happens only on Allow, and only this once. */
function ChangeRequest({
  agent,
  change,
  onAnswer,
}: {
  agent: string;
  change: ChatChange;
  onAnswer: (change: ChatChange, isAllowed: boolean) => Promise<void>;
}) {
  const [isSending, setIsSending] = useState(false);
  const titleID = useId();
  const answer = (isAllowed: boolean) => {
    setIsSending(true);
    void onAnswer(change, isAllowed).finally(() => setIsSending(false));
  };
  return (
    <section className="chat-change" aria-labelledby={titleID}>
      <h3 id={titleID}>
        <AppIcon app={change.app} /> {changeQuestion(change)}
      </h3>
      <p className="chat-note">
        {change.isLookup
          ? `${agent} waits for your answer. If you allow it, this table's records go to ${agentMaker(agent)} to answer this question.`
          : `${agent} waits for your answer. This is everything it would ${change.app === ownApp ? "add" : "send"}:`}
      </p>
      {/* It can scroll, so the keyboard has to reach it. */}
      <div
        className="chat-change-details"
        tabIndex={0}
        role="group"
        aria-label={
          change.isLookup ? "What would be read" : change.app === ownApp ? "What would be added" : "What would be sent"
        }
      >
        {change.details.length === 0 ? <p className="chat-note">No details.</p> : null}
        <dl>
          {change.details.map(({ label, value }, index) => (
            <div key={index}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="chat-actions">
        <GemButton tone="primary" disabled={isSending} onClick={() => answer(true)}>
          Allow
        </GemButton>
        <GemButton tone="secondary" disabled={isSending} onClick={() => answer(false)}>
          Don&apos;t allow
        </GemButton>
      </div>
    </section>
  );
}

function Question({ text, files }: { text: string; files: readonly (ChatFile | File)[] }) {
  return (
    <div className="chat-asked">
      <QuestionFiles files={files} />
      {text ? (
        <p className="chat-question">
          <span className="sr-only">You: </span>
          {text}
        </p>
      ) : null}
    </div>
  );
}

function Answer({ agent, skill, children }: { agent: string; skill?: string; children: ReactNode }) {
  return (
    <div className="chat-answer">
      <h2 className="chat-agent">
        <span aria-hidden>
          <Sparkles size={16} />
        </span>
        {agent}
        {skill ? <small>with {skill}</small> : null}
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
  /** A change that waits for the owner. */
  waiting?: ChatChange;
  onAnswerChange: (change: ChatChange, isAllowed: boolean) => Promise<void>;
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
  waiting,
  onAnswerChange,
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
  }, [messages, live, waiting]);
  // The box gets smaller when the message box below it grows, which would cut off the end.
  useEffect(() => {
    const box = scroller.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (isAtEnd.current) box.scrollTop = box.scrollHeight;
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const progress = waiting
    ? `${agent} asks: ${changeQuestion(waiting)}`
    : live?.looking
      ? `Looking in ${live.looking}…`
      : `${agent} is answering…`;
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
          <Question key={message.messageID} text={message.body} files={message.files} />
        ) : (
          <Answer key={message.messageID} agent={agent} skill={usedSkill(message.sources)}>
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
            <ChangeList sources={message.sources} />
            <LookedIn
              sources={message.sources}
              isShown={shownSources === message.messageID}
              onShow={() => onShowSources(message.messageID)}
              inline={inlineSources}
            />
          </Answer>
        ),
      )}
      {live && !isQuestionSaved ? <Question text={live.question} files={live.files} /> : null}
      {live || isAnswering ? (
        <Answer agent={agent} skill={live ? usedSkill(live.sources) : undefined}>
          {live ? <ChangeList sources={live.sources} /> : null}
          {live?.words ? <Markdown text={live.words} /> : null}
          {waiting ? (
            <ChangeRequest key={waiting.id} agent={agent} change={waiting} onAnswer={onAnswerChange} />
          ) : !live?.words || live.looking ? (
            <p className="chat-note">{progress}</p>
          ) : null}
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
  files,
  onAttach,
  onRemoveFile,
  isPreparing,
  skills,
  skill,
  onSkill,
}: {
  agent: string;
  /** How many connected apps it can use. Undefined until it has said. */
  apps?: number;
  text: string;
  onText: (text: string) => void;
  onSend: () => void;
  /** Undefined until the answer can be stopped. */
  onStop?: () => void;
  isAnswering: boolean;
  canAsk: boolean;
  /** Pictures and PDFs that go with the next message. */
  files: readonly File[];
  onAttach: (files: readonly File[]) => void;
  onRemoveFile: (file: File) => void;
  /** True while a picture is being made small enough to send. */
  isPreparing: boolean;
  skills: readonly ChatSkill[];
  /** The chosen skill's name, or "". */
  skill: string;
  onSkill: (name: string) => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const noteID = useId();
  const canSend = canAsk && !isPreparing && (text.trim() !== "" || files.length > 0);
  useEffect(() => {
    const box = field.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  }, [text]);
  const send = () => {
    if (canSend && !isAnswering) onSend();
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
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        onAttach([...event.dataTransfer.files]);
      }}
    >
      <div className="chat-composer-box">
        <AttachedFiles
          files={files}
          onRemove={(file) => {
            onRemoveFile(file);
            // The button that had the focus is gone.
            field.current?.focus();
          }}
        />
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
          onPaste={(event) => {
            if (event.clipboardData.files.length === 0) return;
            event.preventDefault();
            onAttach([...event.clipboardData.files]);
          }}
        />
        <div className="chat-composer-row">
          <input
            ref={picker}
            type="file"
            hidden
            multiple
            accept={acceptedFiles}
            aria-label="Pictures and PDFs to attach"
            onChange={({ currentTarget }) => {
              onAttach([...(currentTarget.files ?? [])]);
              // The same file can be chosen again after it was removed.
              currentTarget.value = "";
            }}
          />
          <button
            type="button"
            className="chat-attach"
            aria-label="Attach pictures or PDFs"
            onClick={() => picker.current?.click()}
          >
            <Paperclip size={18} aria-hidden />
          </button>
          <span className="chat-tag">
            <Sparkles size={15} aria-hidden /> {agent}
          </span>
          {apps ? (
            <span className="chat-tag">
              <Plug size={15} aria-hidden /> {apps} {apps === 1 ? "app" : "apps"}
            </span>
          ) : null}
          {skills.length > 0 ? (
            <span className="chat-tag chat-skill">
              <WandSparkles size={15} aria-hidden />
              <select aria-label="Skill" value={skill} onChange={(event) => onSkill(event.target.value)}>
                <option value="">No skill</option>
                {skills.map(({ name }) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </span>
          ) : null}
          <span className="chat-can">
            <Hand size={15} aria-hidden />
            <span className="chat-can-full">Asks before a change</span>
            <span className="chat-can-short">Asks first</span>
          </span>
          {isAnswering ? (
            <button type="button" className="chat-send" aria-label="Stop answering" disabled={!onStop} onClick={onStop}>
              <Square size={16} aria-hidden />
            </button>
          ) : (
            <button type="submit" className="chat-send" aria-label="Send" disabled={!canSend}>
              <ArrowUp size={20} aria-hidden />
            </button>
          )}
        </div>
      </div>
      {skill ? (
        <p className="chat-note chat-skill-note">{skills.find(({ name }) => name === skill)?.description}</p>
      ) : null}
      <p id={noteID} className="chat-note">
        Your messages and files, and what {agent} reads to answer them, go to {agentMaker(agent)}.
      </p>
    </form>
  );
}

export const composerID = "chat-composer";
