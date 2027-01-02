import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { workspaceQueryKeys } from "./workspaceQueries";
import type { ChatAgent, ChatChange, ChatSource, ChatStreamEvent } from "../types";

/** Chats with an agent (#862). */
export const chatQueryKeys = {
  agents: ["chat", "agents"] as const,
  skills: ["chat", "skills"] as const,
  list: ["chat", "list"] as const,
  one: (conversationID: string) => ["chat", "one", conversationID] as const,
};

/** Asking whether the agent is signed in starts its program, so it isn't repeated on its own. */
export function useChatAgentsQuery() {
  return useQuery({
    queryKey: chatQueryKeys.agents,
    queryFn: ({ signal }) => api.listChatAgents(signal),
    staleTime: 60_000,
  });
}

export function useChatSkillsQuery() {
  return useQuery({
    queryKey: chatQueryKeys.skills,
    queryFn: ({ signal }) => api.listChatSkills(signal),
    staleTime: 60_000,
  });
}

export function useChatsQuery() {
  return useQuery({ queryKey: chatQueryKeys.list, queryFn: ({ signal }) => api.listChats(signal) });
}

/** While an answer this page isn't listening to is being written, it is looked up again until it is saved. */
export function useChatQuery(conversationID: string | undefined) {
  return useQuery({
    queryKey: chatQueryKeys.one(conversationID ?? ""),
    queryFn: ({ signal }) => api.getChat(conversationID ?? "", signal),
    enabled: conversationID !== undefined,
    // An answer can have been saved while another page was open.
    refetchOnMount: "always",
    refetchInterval: ({ state }) => (state.data?.isAnswering ? 2000 : false),
  });
}

export function useDeleteChatMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (conversationID: string) => api.deleteChat(conversationID),
    onSuccess: () => client.invalidateQueries({ queryKey: chatQueryKeys.list }),
  });
}

/** An answer while it is being written. */
export interface LiveAnswer {
  question: string;
  /** The files sent with it. */
  files: readonly File[];
  words: string;
  /** The app it is looking in now. */
  looking?: string;
  sources: ChatSource[];
  /** What it waits for the owner to allow. */
  waiting?: ChatChange;
  /** The message it became. */
  savedAs?: number;
}

/** Where a question waits until its new conversation has an ID. */
export const newChat = "new";

const withEvent = (answer: LiveAnswer, event: ChatStreamEvent): LiveAnswer => {
  switch (event.type) {
    case "looking":
      return { ...answer, looking: event.app };
    case "source":
      return { ...answer, sources: [...answer.sources, event.source] };
    case "words":
      return { ...answer, words: answer.words + event.text, looking: undefined };
    case "startedOver":
      return { ...answer, words: "" };
    case "asking":
      return { ...answer, waiting: event.change, looking: undefined };
    case "answered":
      return { ...answer, waiting: undefined };
    case "saved":
      return { ...answer, savedAs: event.message?.messageID };
    default:
      return answer;
  }
};

/** The answers being written now, by conversation. Leaving the page stops listening, not the answers. */
export function useLiveAnswers() {
  const client = useQueryClient();
  const [answers, setAnswers] = useState<Record<string, LiveAnswer>>({});
  const listening = useRef<AbortController>(null);
  useEffect(() => {
    const controller = new AbortController();
    listening.current = controller;
    return () => controller.abort();
  }, []);

  /** Settles when the answer is saved. `onStarted` gets the conversation's ID. */
  const ask = useCallback(
    async (
      question: { conversationID?: string; text: string; skill?: string; files?: readonly File[] },
      onStarted: (conversationID: string) => void,
    ) => {
      const { conversationID, text, files = [] } = question;
      const signal = listening.current?.signal;
      let key = conversationID ?? newChat;
      // React runs these later, so each keeps the key it was made with.
      const change = (next: (answer: LiveAnswer) => LiveAnswer, of = key) =>
        setAnswers((all) => (all[of] ? { ...all, [of]: next(all[of]) } : all));
      const finish = (of = key) =>
        setAnswers((all) => Object.fromEntries(Object.entries(all).filter(([other]) => other !== of)));
      setAnswers((all) => ({ ...all, [conversationID ?? newChat]: { question: text, files, words: "", sources: [] } }));
      try {
        await api.askChat(
          question,
          (event) => {
            if (event.type === "started") {
              const id = event.conversation.conversationID;
              const before = key;
              setAnswers(({ [before]: answer, ...others }) => ({ ...others, [id]: answer }));
              key = id;
              void client.invalidateQueries({ queryKey: chatQueryKeys.one(id) });
              void client.invalidateQueries({ queryKey: chatQueryKeys.list });
              onStarted(id);
            } else if (event.type === "apps") {
              client.setQueryData<ChatAgent[]>(chatQueryKeys.agents, (agents) =>
                agents?.map((agent, index) => (index === 0 ? { ...agent, apps: event.apps } : agent)),
              );
            } else {
              // A page it added shows in the sidebar at once. Only Gem Life's own pages have such an address (#869).
              if (event.type === "source" && event.source.change === "done" && event.source.url?.startsWith("/p/"))
                void client.invalidateQueries({ queryKey: workspaceQueryKeys.pages });
              change((answer) => withEvent(answer, event));
            }
          },
          signal,
        );
      } finally {
        if (!signal?.aborted) {
          // The saved answer is on screen before the live one goes away.
          if (key !== newChat) await client.invalidateQueries({ queryKey: chatQueryKeys.one(key) });
          void client.invalidateQueries({ queryKey: chatQueryKeys.list });
          finish();
        }
      }
    },
    [client],
  );
  return { answers, ask };
}
