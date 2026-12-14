import { useState, useEffect , useMemo,useRef} from "react";
import { useParams, useLocation, useNavigate } from "react-router";
import { z } from "zod";
import type { InferResponseType } from "hono/client";
import { useKeyboard } from "@opentui/react";
import { type ModeType } from "@CleoCode/shared";
import { SessionShell } from "../components/session-shell";
import { ToolApprovalPrompt } from "../components/tool-approval-prompt";
import { UserMessage, BotMessage , ErrorMessage} from "../components/messages";
import { useToast } from "../providers/toast";
import { useChat, InsufficientCreditsError } from "../hooks/use-chat";
import { usePromptConfig } from "../providers/prompt-config";
import type { Message } from "../hooks/use-chat";
import { apiClient } from "../lib/api-client";
import { getErrorMessage } from "../lib/http-errors";
import { useKeyboardLayer } from "../providers/keyboard-layer";
import { SESSION_COST_WARNING_USD } from "../lib/config";
import { formatUsd } from "../lib/usage-format";
import { parseByokError } from "../lib/model-selection";
import { setKeyStatus } from "../lib/key-store";
import { parseQualifiedModelId } from "@CleoCode/shared";
import { attachmentPath } from "../lib/file-mentions";
import { lastAssistantMessageIsCompleteWithToolCalls } from "ai";

type SessionData = InferResponseType<(typeof apiClient.sessions)[":id"]["$get"], 200>;

const sessionLocationSchema = z.object({
  session: z.custom<SessionData>((val) => val != null && typeof val === "object" && "id" in val, ),
  initialPrompt: z
    .object({
      message: z.string(),
      mode: z.custom<ModeType>(),
      model: z.string(),
    })
    .optional(),
});

/**
 * The last reply is still being worked on: streaming, or between requests of
 * the agent loop (a local tool is running, or its result is about to be sent).
 * Exported for tests.
 */
export function isReplyInProgress(messages: Message[], status: string): boolean {
  const last = messages.at(-1);
  if (last?.role !== "assistant") return false;
  if (status === "submitted" || status === "streaming") return true;
  if (status === "error") return false;
  const toolParts = last.parts.filter((part) => part.type === "dynamic-tool" || part.type.startsWith("tool-"));
  const waiting = toolParts.some((part) => {
    const state = (part as { state?: string }).state;
    return state === "input-streaming" || state === "input-available";
  });
  return waiting || lastAssistantMessageIsCompleteWithToolCalls({ messages });
}

function ChatMessage(
  { msg, streaming = false }:{
    msg: Message;
    /** The reply being generated right now: tool calls are shown only then. */
    streaming?: boolean;
  }
){
  if (msg.role === "user") {
    const texts = msg.parts.filter((p) => p.type === "text").map((p) => p.text);
    // `@path` attachments are extra text parts: show their paths, not contents.
    const attached = texts.map(attachmentPath).filter((path): path is string => path != null);
    const text = texts.filter((t) => attachmentPath(t) == null).join("");
    return <UserMessage message={text} mode={msg.metadata?.mode ?? "BUILD"} attachments={attached} />;
  }

  return (<BotMessage 
     parts={msg.parts}
     model={msg.metadata?.model ?? "unknown"}
     mode={msg.metadata?.mode ?? "BUILD"}
     durationMs={msg.metadata?.durationMs}
     usage={msg.metadata?.usage}
     streaming={streaming}
  />);
};

function SessionChat({ 
  session,
  initialPrompt,
}: { 
  initialPrompt?: {
    message: string;
    mode: ModeType;
    model: string;
  };
session: SessionData }) {
  const [initialMessages] = useState(() => session.messages as unknown as Message[]);
  const { isTopLayer } = useKeyboardLayer();
  const { messages, status, sessionUsage, submit, abort , interrupt ,error, pendingApproval, respondToApproval } = useChat(
    session.id, 
    initialMessages
  );

  const hasSubmittedInitialPromptRef = useRef(false);

  const { mode, model } = usePromptConfig();
  const toast = useToast();

  // Sends, then reports @mentions that could not be attached.
  const send = (userText: string, sendMode: ModeType, sendModel: string) => {
    void submit({ userText, mode: sendMode, model: sendModel }).then((problems) => {
      if (problems.length === 0) return;
      toast.show({
        variant: "info",
        duration: 7000,
        message: problems.map((problem) => `@${problem.path} ${problem.reason}.`).join(" "),
      });
    });
  };

  // Warn once when the running total crosses the threshold during this visit.
  // Seeded with the loaded total so reopening an already-expensive session
  // does not toast on mount (the status bar still highlights it).
  const lastCostRef = useRef(sessionUsage.costUsd);
  useEffect(() => {
    const previous = lastCostRef.current;
    lastCostRef.current = sessionUsage.costUsd;
    if (previous <= SESSION_COST_WARNING_USD && sessionUsage.costUsd > SESSION_COST_WARNING_USD) {
      toast.show({
        variant: "info",
        duration: 6000,
        message: `This session has used ${formatUsd(sessionUsage.costUsd)} (over ${formatUsd(SESSION_COST_WARNING_USD)}). Run /usage for details.`,
      });
    }
  }, [sessionUsage.costUsd, toast]);

  // Out of credits (402 from require-credits-balance): point at /upgrade.
  useEffect(() => {
    if (error instanceof InsufficientCreditsError) {
      toast.show({ variant: "error", duration: 6000, message: error.message });
    }
  }, [error, toast]);

  // BYOK errors (`[byok_code] …` in the stream, or 422 before it): show the
  // provider's message with the /keys hint; mark a rejected key in /keys.
  // These never log the user out of CleoCode.
  const byokError = parseByokError(error);
  useEffect(() => {
    if (!byokError) return;
    toast.show({ variant: "error", duration: 8000, message: byokError.message });
    if (byokError.code === "byok_invalid_key") {
      const failedModel = messages.findLast((m) => m.metadata?.model)?.metadata?.model ?? model;
      const provider = parseQualifiedModelId(failedModel)?.provider;
      if (provider) setKeyStatus(provider, "invalid");
    }
  }, [byokError?.code, byokError?.message]);

  useEffect(() => {
    return () => {
      void abort();
    };
  },[abort]);

  useKeyboard((key) => {
    if (key.name === "escape" && isTopLayer("base") && status === "streaming"){
      key.preventDefault();
      interrupt();
    }
  });

  useEffect(() => {
    if (!initialPrompt || hasSubmittedInitialPromptRef.current) return;
    hasSubmittedInitialPromptRef.current = true;
    send(initialPrompt.message, initialPrompt.mode, initialPrompt.model);
  },[initialPrompt, submit])

  return (
    <SessionShell
      onSubmit={(text) => send(text, mode, model)}
      loading={status === "submitted" || status === "streaming"}
      interruptible={status === "submitted" || status === "streaming"}
      usage={sessionUsage}
      approval={
        pendingApproval ? (
          <ToolApprovalPrompt
            key={pendingApproval.toolCallId}
            request={pendingApproval}
            onRespond={respondToApproval}
          />
        ) : null
      }
    >
      {messages.map((msg, index) => (
        <ChatMessage
          key={msg.id}
          msg={msg}
          streaming={index === messages.length - 1 && isReplyInProgress(messages, status)}
        />
      ))}
      {error && <ErrorMessage message={byokError?.message ?? error.message} />}
    </SessionShell>
  )
}

export function Session() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();

  const prefetched = useMemo(() => {
    const parsed  = sessionLocationSchema.safeParse(location.state);
    return parsed.success ? parsed.data : null;
  },[location.state]);

  const [session, setSession] = useState<SessionData | null>(prefetched?.session ?? null);

  useEffect(() =>{
    if (prefetched?.session) return;

    setSession(null);

    if (!id) return;

    let ignore = false;

    const fetchSession = async () => {
      try {
        const res = await apiClient.sessions[":id"].$get({
           param: { id } 
          });
        if (ignore) return;
        if (!res.ok) throw new Error(await getErrorMessage(res));
        const resolved = await res.json();
        setSession(resolved);
      } catch(err) {
        if (ignore) return;
        toast.show({
          variant: "error",
          message: err instanceof Error ? err.message : "Failed to load session",
        });
        navigate("/", { replace: true });
      }
    };

    fetchSession();
    return () => {
      ignore = true;
    };
  },[ id, navigate, toast, prefetched]);

  if (!session) {
    return (
      <SessionShell onSubmit={() => {}} inputDisabled loading>
        {null}
      </SessionShell>
    );
  }
return (
  <SessionChat 
    session={session} 
    key={session.id} 
    initialPrompt={prefetched?.initialPrompt} 
  />);
};
