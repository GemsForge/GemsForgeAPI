import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Download, List, SquarePen, Trash2 } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { GemButton } from "@gemsforge/ui-tamagui";
import { api, APIError } from "@gemsforge/engine/api";
import { QueryFeedback } from "@gemsforge/engine/components/QueryFeedback";
import {
  chatQueryKeys,
  newChat,
  useChatAgentsQuery,
  useChatQuery,
  useChatSkillsQuery,
  useChatsQuery,
  useDeleteChatMutation,
  useLiveAnswers,
} from "@gemsforge/engine/data/chatQueries";
import { useMediaQuery } from "@gemsforge/engine/hooks/useMediaQuery";
import type {
  ChatAgent,
  ChatChange,
  ChatConversation,
  ChatConversationDetail,
  ChatSource,
} from "@gemsforge/engine/types";
import { messageFor, NeedsUpdate, needsUpdate } from "../budget/MonthPage";
import { useAppShell } from "../workspace/AppShell";
import { appSources, chatDay, chatFileName, chatMarkdown, ownApp, usedSkill } from "./chatText";
import { fitFiles, prepareFiles } from "./chatFiles";
import { AppIcon, Composer, composerID, Conversation, SourceList } from "./Conversation";

const focusComposer = () => document.getElementById(composerID)?.focus();

/** What to do before the agent can answer. The chats already saved stay open to read. */
function AgentSetup({ agent, isChecking, onCheck }: { agent: ChatAgent; isChecking: boolean; onCheck: () => void }) {
  if (agent.state === "ready") return null;
  return (
    <section className="chat-setup" aria-label={`Set up ${agent.name}`}>
      {agent.state === "missing" ? (
        <p>
          <strong>{agent.name} isn&apos;t on this Mac yet.</strong> Gem Life asks the {agent.name} program installed
          here.{" "}
          <a href="https://code.claude.com/docs/en/setup" target="_blank" rel="noreferrer">
            How to install it<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
      ) : (
        <p>
          <strong>{agent.name} is signed out.</strong> In Terminal, run <code>claude auth login</code> and sign in with
          your Claude account.
        </p>
      )}
      <GemButton tone="secondary" disabled={isChecking} onClick={onCheck}>
        {isChecking ? "Checking…" : "Check again"}
      </GemButton>
    </section>
  );
}

function PastChats({
  chats,
  openID,
  onOpen,
}: {
  chats: readonly ChatConversation[];
  openID?: string;
  onOpen: () => void;
}) {
  return (
    <nav className="chat-past" aria-label="Past chats">
      <Link className="chat-new" to="/chat" onClick={onOpen}>
        <SquarePen size={16} aria-hidden /> New chat
      </Link>
      <h2>Past chats</h2>
      {chats.length === 0 ? <p className="chat-note">Your chats will be listed here.</p> : null}
      <ul>
        {chats.map(({ conversationID, title, updatedAt }) => (
          <li key={conversationID}>
            <Link
              to={`/chat/${conversationID}`}
              aria-current={conversationID === openID ? "page" : undefined}
              onClick={onOpen}
            >
              <strong>{title}</strong>
              <small>{chatDay(updatedAt)}</small>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function SourcesColumn({ agent, sources }: { agent?: ChatAgent; sources?: readonly ChatSource[] }) {
  return (
    <aside className="chat-sources" aria-label="Where answers come from">
      <h2>Where this came from</h2>
      {sources && appSources(sources).length > 0 ? (
        <SourceList sources={sources} />
      ) : (
        <p className="chat-note">
          {sources
            ? "This answer didn't look in your apps."
            : "When an answer looks in one of your apps, what it read is listed here."}
        </p>
      )}
      {agent ? (
        <>
          <h2>Connected apps</h2>
          {agent.apps === undefined ? (
            <p className="chat-note">The apps you connected in {agent.name} show here after your first question.</p>
          ) : agent.apps.length === 0 ? (
            <p className="chat-note">{agent.name} has no connected apps.</p>
          ) : (
            <ul className="chat-rows">
              {agent.apps.map(({ name, canLook }) => (
                <li key={name}>
                  <AppIcon app={name} />
                  <span>
                    <strong>{name}</strong>
                    <small>
                      {name === ownApp
                        ? "Finds your pages and tables, and asks before it reads records or adds a page"
                        : canLook
                          ? "Looks, and asks before a change"
                          : "Not used here yet"}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
    </aside>
  );
}

function ChatHeader({
  detail,
  agent,
  isBusy,
  onDelete,
}: {
  detail: ChatConversationDetail;
  agent: string;
  isBusy: boolean;
  onDelete: () => Promise<void>;
}) {
  const [isAsking, setIsAsking] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const { title } = detail.conversation;
  const download = () => {
    const url = URL.createObjectURL(new Blob([chatMarkdown(detail, agent)], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = chatFileName(title);
    link.click();
    // Safari reads the file after the click returns.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <header className="chat-header">
      <h1>{title}</h1>
      {isAsking ? (
        <div className="chat-confirm" role="group" aria-label="Delete this chat">
          <span>Delete this chat for good?</span>
          <GemButton
            tone="primary"
            disabled={isDeleting}
            onClick={() => {
              setIsDeleting(true);
              void onDelete().finally(() => setIsDeleting(false));
            }}
          >
            Delete
          </GemButton>
          {/* eslint-disable-next-line jsx-a11y/no-autofocus -- the button that had the focus is gone */}
          <button type="button" className="budget-download" autoFocus onClick={() => setIsAsking(false)}>
            Keep it
          </button>
        </div>
      ) : (
        <div className="chat-actions">
          <button type="button" className="budget-download" onClick={download}>
            <Download size={16} aria-hidden /> Export
          </button>
          <button type="button" className="budget-download" disabled={isBusy} onClick={() => setIsAsking(true)}>
            <Trash2 size={16} aria-hidden /> Delete
          </button>
        </div>
      )}
    </header>
  );
}

/** Chats with Claude, which runs on this Mac and can look in the owner's apps (#862). It changes something there only after a yes (#864). */
export function ChatView() {
  const { conversationID } = useParams();
  const navigate = useNavigate();
  const isNarrow = useMediaQuery("(max-width: 760px)");
  const hasNoColumn = useMediaQuery("(max-width: 1180px)");
  const agents = useChatAgentsQuery();
  const chats = useChatsQuery();
  const chat = useChatQuery(conversationID);
  const skills = useChatSkillsQuery();
  const client = useQueryClient();
  const remove = useDeleteChatMutation();
  const { answers, ask } = useLiveAnswers();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [attached, setAttached] = useState<Record<string, readonly File[]>>({});
  const [preparing, setPreparing] = useState(0);
  const [chosenSkills, setChosenSkills] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<{ key: string; message: string } | null>(null);
  const [isListOpen, setIsListOpen] = useState(false);
  const [shown, setShown] = useState<number | null>(null);
  // Which chat is on screen, for an answer that starts after the owner moved on.
  const openKey = useRef("");

  // What is attached when a picture is ready, which can be later than when it was chosen.
  const attachedNow = useRef(attached);
  useEffect(() => {
    attachedNow.current = attached;
  }, [attached]);

  const key = conversationID ?? newChat;
  useEffect(() => {
    openKey.current = key;
  }, [key]);

  const agent = agents.data?.[0];
  const name = agent?.name ?? "Claude";
  const detail = conversationID ? chat.data : undefined;
  const messages = detail?.messages ?? [];
  // Once the saved answer is listed, the live one is the same answer twice.
  const live = messages.some(({ messageID }) => messageID === answers[key]?.savedAs) ? undefined : answers[key];
  const isAnswering = live !== undefined || detail?.isAnswering === true;
  const waiting = live ? live.waiting : detail?.waiting;
  const canAsk = agent?.state === "ready" && !(conversationID && !detail);
  useAppShell({ title: "Chat", recordCount: 0 });

  const draft = drafts[key] ?? "";
  const setDraft = (text: string, of = key) => setDrafts((all) => ({ ...all, [of]: text }));

  const files = attached[key] ?? [];
  const attach = async (added: readonly File[]) => {
    if (added.length === 0) return;
    const to = key;
    setProblem(null);
    setPreparing((count) => count + 1);
    const { ready, problems } = await prepareFiles(added);
    setPreparing((count) => count - 1);
    const fitted = fitFiles(attachedNow.current[to] ?? [], ready);
    setAttached((all) => ({ ...all, [to]: fitted.files }));
    const message = [...problems, ...fitted.problems].join(" ");
    if (message) setProblem({ key: to, message });
  };

  const answered = messages.filter(({ author }) => author === "agent");
  // Without a choice, the next question uses the last answer's skill.
  const lastSources = live?.sources ?? answered.at(-1)?.sources ?? [];
  const wantedSkill = chosenSkills[key] ?? usedSkill(lastSources) ?? "";
  const skill = skills.data?.some(({ name }) => name === wantedSkill) ? wantedSkill : "";

  const send = (text: string, isDraft: boolean) => {
    const from = key;
    let startedAs: string | undefined;
    setProblem(null);
    setShown(null);
    const sent = isDraft ? files : [];
    if (isDraft) {
      setDraft("");
      setAttached((all) => ({ ...all, [from]: [] }));
    }
    ask({ conversationID, text, skill: skill || undefined, files: sent.length > 0 ? sent : undefined }, (id) => {
      startedAs = id;
      // Only from the page it was asked on.
      if (from === newChat && openKey.current === newChat) void navigate(`/chat/${id}`, { replace: true });
    }).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (startedAs) {
        setProblem({ key: startedAs, message: "Gem Life stopped hearing the answer. What was saved is shown." });
        return;
      }
      setProblem({ key: from, message: messageFor(error) });
      // The question never reached a conversation, so it goes back in the box.
      if (isDraft) {
        setDrafts((all) => ({ ...all, [from]: all[from] || text }));
        setAttached((all) => ({ ...all, [from]: fitFiles(sent, all[from] ?? []).files }));
      }
      if (error instanceof APIError && error.status === 503) void agents.refetch();
    });
  };
  const stop = () => {
    if (!conversationID) return;
    api.stopChat(conversationID).catch((error: unknown) => setProblem({ key, message: messageFor(error) }));
  };

  const answerChange = async (change: ChatChange, isAllowed: boolean) => {
    if (!conversationID) return;
    setProblem(null);
    try {
      await api.answerChatChange(conversationID, change.id, isAllowed);
    } catch (error) {
      setProblem({ key, message: messageFor(error) });
    }
    await client.invalidateQueries({ queryKey: chatQueryKeys.one(conversationID) });
    // The button that had the focus is gone.
    focusComposer();
  };

  const broken = [chats.error, chat.error, agents.error].find(needsUpdate);
  if (broken) return <NeedsUpdate error={broken} />;

  // Without a choice, the column follows the newest answer.
  const shownAnswer = messages.find(({ messageID }) => messageID === shown) ?? answered.at(-1);
  const columnSources = live ? live.sources : shownAnswer?.sources;
  const showList = !isNarrow || isListOpen;

  return (
    <div className="chat-page">
      {isNarrow ? (
        <div className="chat-bar">
          <button
            type="button"
            className="budget-download"
            aria-expanded={isListOpen}
            onClick={() => setIsListOpen(!isListOpen)}
          >
            <List size={18} aria-hidden /> All chats
          </button>
          <Link className="budget-download" to="/chat" onClick={() => setIsListOpen(false)}>
            <SquarePen size={18} aria-hidden /> New chat
          </Link>
        </div>
      ) : null}
      {showList ? (
        chats.data ? (
          <PastChats chats={chats.data} openID={conversationID} onOpen={() => setIsListOpen(false)} />
        ) : (
          <div className="chat-past">
            <QueryFeedback query={chats} />
          </div>
        )
      ) : null}
      {isNarrow && isListOpen ? (
        <h1 className="sr-only">Chat</h1>
      ) : (
        <section className="chat-main" aria-label="Conversation">
          {detail ? (
            <ChatHeader
              key={`header ${key}`}
              detail={detail}
              agent={name}
              isBusy={isAnswering}
              onDelete={async () => {
                try {
                  await remove.mutateAsync(key);
                  void navigate("/chat", { replace: true });
                } catch (error) {
                  setProblem({ key, message: messageFor(error) });
                }
              }}
            />
          ) : (
            <h1 className="sr-only">Chat</h1>
          )}
          {conversationID && !detail && !live ? (
            <div className="chat-messages">
              <QueryFeedback query={chat} />
            </div>
          ) : messages.length === 0 && !live ? (
            <div className="chat-welcome">
              <h2>What would you like to do?</h2>
              <p>
                {name} can look at your tables, and in the apps you connected to it. It asks you before it reads a
                table's records, and before it adds, changes or sends anything in those apps.
              </p>
            </div>
          ) : (
            <Conversation
              key={`messages ${key}`}
              agent={name}
              messages={messages}
              live={live}
              isAnswering={isAnswering}
              shownSources={hasNoColumn ? (shown ?? undefined) : live ? undefined : shownAnswer?.messageID}
              onShowSources={(messageID) => setShown(hasNoColumn && shown === messageID ? null : messageID)}
              inlineSources={hasNoColumn}
              onAskAgain={(question) => send(question, false)}
              canAsk={canAsk}
              waiting={waiting}
              onAnswerChange={answerChange}
            />
          )}
          <div className="chat-foot">
            {agent ? (
              <AgentSetup agent={agent} isChecking={agents.isFetching} onCheck={() => void agents.refetch()} />
            ) : agents.error ? (
              <QueryFeedback query={agents} />
            ) : null}
            <p className="chat-problem" role="alert">
              {problem?.key === key ? problem.message : ""}
            </p>
            <Composer
              agent={name}
              apps={agent?.apps?.filter(({ canLook }) => canLook).length}
              text={draft}
              onText={setDraft}
              onSend={() => {
                send(draft.trim(), true);
                focusComposer();
              }}
              onStop={conversationID ? stop : undefined}
              isAnswering={isAnswering}
              canAsk={canAsk}
              files={files}
              onAttach={(added) => void attach(added)}
              onRemoveFile={(file) =>
                setAttached((all) => ({ ...all, [key]: files.filter((other) => other !== file) }))
              }
              isPreparing={preparing > 0}
              skills={skills.data ?? []}
              skill={skill}
              onSkill={(name) => setChosenSkills((all) => ({ ...all, [key]: name }))}
            />
          </div>
        </section>
      )}
      {hasNoColumn ? null : <SourcesColumn agent={agent} sources={columnSources} />}
    </div>
  );
}
