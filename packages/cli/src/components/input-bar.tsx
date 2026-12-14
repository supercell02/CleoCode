import {
  useRef,
  useState,
  useCallback,
  useEffect,
  type RefObject,
} from "react";

import { TextAttributes } from "@opentui/core";
import type { TextareaRenderable, ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard, useRenderer } from "@opentui/react";
import type { KeyBinding } from "@opentui/core";
import { EmptyBorder } from "./border";
import { StatusBar, type StatusBarUsage } from "./status-bar";
import { CommandMenu } from "./command-menu";
import type { Command } from "./command-menu/types";
import { useCommandMenu } from "./command-menu/use-command-menu";
import { useToast } from "../providers/toast";
import { useKeyboardLayer } from "../providers/keyboard-layer";
import { useDialog } from "../providers/dialog";
import { useTheme } from "../providers/theme";
import { useNavigate } from "react-router";
import { usePromptConfig } from "../providers/prompt-config";
import { modeColor } from "../lib/mode-style";
import {
  findActiveMention,
  getMentionCandidates,
  type MentionCandidate,
  type MentionMatch,
} from "../lib/mention-candidates";

const MAX_VISIBLE_MENTIONS = 8;
type FileMentionMenuProps = {
  candidates: MentionCandidate[];
  selectedIndex: number;
  scrollRef: RefObject<ScrollBoxRenderable | null>;
  onSelect: (index: number) => void;
  onExecute: (index: number) => void;
};

function FileMentionMenu({
  candidates,
  selectedIndex,
  scrollRef,
  onSelect,
  onExecute,
}: FileMentionMenuProps) {
  const { colors } = useTheme();
  const visibleHeight = Math.min(candidates.length, MAX_VISIBLE_MENTIONS);

  if (candidates.length === 0) {
    return (
      <box paddingX={1}>
        <text attributes={TextAttributes.DIM}>
          No matching files, folders or skills
        </text>
      </box>
    );
  }

  return (
    <scrollbox ref={scrollRef} height={visibleHeight}>
      {candidates.map((candidate, index) => {
        const isSelected = index === selectedIndex;
        return (
          <box
            key={candidate.path}
            flexDirection="row"
            paddingX={1}
            height={1}
            overflow="hidden"
            backgroundColor={isSelected ? colors.selection : undefined}
            onMouseMove={() => onSelect(index)}
            onMouseDown={() => onExecute(index)}
          >
            <box flexGrow={1} overflow="hidden" flexShrink={1}>
              <text selectable={false} fg={isSelected ? "black" : "white"}>
                {candidate.path}
                {candidate.kind === "skill" && candidate.description ? (
                  <span fg={isSelected ? "black" : "gray"}>  {candidate.description}</span>
                ) : null}
              </text>
            </box>
            <box width={8} alignItems="flex-end" flexShrink={0}>
              <text selectable={false} fg={isSelected ? "black" : candidate.kind === "skill" ? colors.info : "gray"}>
                {candidate.kind === "directory" ? "Folder" : candidate.kind === "skill" ? "Skill" : "File"}
              </text>
            </box>
          </box>
        );
      })}
    </scrollbox>
  );
}
type Props = {
  onSubmit: (value: string) => void;
  disabled?: boolean;
  usage?: StatusBarUsage | null;
};

export const TEXTAREA_KEY_BINDINGS: KeyBinding[] = [
  { name: "return", action: "submit" },
  { name: "enter", action: "submit" },
  { name: "return", shift: true, action: "newline" },
  { name: "enter", shift: true, action: "newline" },
];

export function InputBar({ onSubmit, disabled, usage }: Props) {
  const { mode, toggleMode, setMode, model, setModel } = usePromptConfig();
  const textareaRef = useRef<TextareaRenderable>(null);
  const onSubmitRef = useRef<() => void>(() => {});
  const activeMentionRef = useRef<MentionMatch | null>(null);
  const mentionScrollRef = useRef<ScrollBoxRenderable | null>(null);

  const renderer = useRenderer();
  const toast = useToast();
  const navigate = useNavigate();
  const dialog = useDialog();
  const { isTopLayer, setResponder, push, pop } = useKeyboardLayer();

  const [activeMention, setActiveMention] = useState<MentionMatch | null>(null);
  const [mentionCandidates, setMentionCandidates] = useState<
    MentionCandidate[]
  >([]);
  const [mentionSelectedIndex, setMentionSelectedIndex] = useState(0);

  const { colors } = useTheme();
  const {
    showCommandMenu,
    commandQuery,
    selectedIndex,
    scrollRef,
    handleContentChange,
    resolveCommand,
    setSelectedIndex,
  } = useCommandMenu();

  const showMentionMenu = activeMention !== null;

  const closeMentionMenu = useCallback(() => {
    activeMentionRef.current = null;
    setActiveMention(null);
    setMentionCandidates([]);
    pop("mention");
  }, [pop]);

  const syncMentionMenu = useCallback(
    (text: string, cursorOffset: number) => {
      const nextMention = findActiveMention(text, cursorOffset);
      const previousMention = activeMentionRef.current;
      const mentionChanged =
        previousMention?.start !== nextMention?.start ||
        previousMention?.end !== nextMention?.end ||
        previousMention?.query !== nextMention?.query;

      if (!nextMention) {
        if (previousMention) {
          closeMentionMenu();
        }
        return;
      }
      activeMentionRef.current = nextMention;
      setActiveMention(nextMention);
      push("mention", () => {
        closeMentionMenu();
        return true;
      });

      if (mentionChanged) {
        setMentionSelectedIndex(0);
        mentionScrollRef.current?.scrollTo(0);
      }
    },
    [closeMentionMenu, push],
  );

  const handleTextareaContentChange = useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const text = textarea.plainText;
    handleContentChange(textarea.plainText);
    syncMentionMenu(text, textarea.cursorOffset);
  }, [ handleContentChange, syncMentionMenu]);

  const handleSubmit = useCallback(() => {
    if (disabled) return;

    const textarea = textareaRef.current;
    if (!textarea) return;

    const text = textarea.plainText.trim();
    if (text.length === 0) return;

    onSubmit(text);
    textarea.setText("");
  }, [disabled, onSubmit]);
  const handleMentionSelect = useCallback(
    (index: number) => {
        const textarea = textareaRef.current;
        const mention = activeMentionRef.current;
        const candidate = mentionCandidates[index];

        if (!textarea || !mention || !candidate) return;

        // Folder: keep the menu open to pick inside it. File: done, add a space.
        const isFolder = candidate.kind === "directory";
        const before = textarea.plainText.slice(0, mention.start);
        const after = textarea.plainText.slice(mention.end);
        const insertion = isFolder || after.startsWith(" ") ? `@${candidate.path}` : `@${candidate.path} `;
        const newText = `${before}${insertion}${after}`;

        textarea.replaceText(newText);
        textarea.cursorOffset = before.length + insertion.length + (isFolder || !after.startsWith(" ") ? 0 : 1);
        if (isFolder) syncMentionMenu(newText, textarea.cursorOffset);
        else closeMentionMenu();
    },[syncMentionMenu, closeMentionMenu, mentionCandidates]);
  const handleTextareaCursorChange = useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    syncMentionMenu(textarea.plainText, textarea.cursorOffset);
  }, [syncMentionMenu]);

  const handleCommand = useCallback(
    (command: Command | undefined) => {
      const textarea = textareaRef.current;
      if (!textarea || !command) return;

      textarea.setText("");

      if (command.action) {
        command.action({
          exit: () => renderer.destroy(),
          toast,
          dialog,
          mode,
          navigate,
          setMode,
          model,
          setModel,
          sessionUsage: usage ?? null,
          insertText: (text: string) => textareaRef.current?.insertText(text),
        });
      } else {
        textarea.insertText(command.value + " ");
      }
    },
    [mode, setMode, model, setModel, renderer, toast, dialog, navigate, usage],
  );

  const handleCommandExecute = useCallback(
    (index: number) => {
      const command = resolveCommand(index);
      handleCommand(command);
    },
    [resolveCommand, handleCommand],
  );

  useEffect(() => {
    if(!showMentionMenu){
        setMentionCandidates([]);
        return;
    }

    let ignore = false;
    const loadCandidates = async () => {
        const nextCandidates = await getMentionCandidates(activeMention.query);
        if (ignore) return;

        setMentionCandidates(nextCandidates);
        setMentionSelectedIndex((currentIndex) => {
            if (nextCandidates.length === 0) {
                return 0;
            }
            return Math.min(currentIndex, nextCandidates.length - 1);
        });
    };

    void loadCandidates();

    return () => {
        ignore = true;
    };
  }, [activeMention]);


  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    textarea.onSubmit = () => {
      onSubmitRef.current();
    };
  }, []);

  onSubmitRef.current = () => {
    if (disabled) return;

    if (showCommandMenu) {
      const command = resolveCommand(selectedIndex);
      handleCommand(command);
      return;
    }

    if( showMentionMenu) {
        const candidate = mentionCandidates[mentionSelectedIndex];
        if (candidate) {
            handleMentionSelect(mentionSelectedIndex);
            return;
        }
    }

    handleSubmit();
  };

  useKeyboard((key) => {
    if (disabled) return;
    if (!isTopLayer("base")) return;
    if (key.name === "tab") {
      key.preventDefault();
      toggleMode();
    }
  });

  useEffect(() => {
    setResponder("base", () => {
      if (disabled) return false;

      const textarea = textareaRef.current;
      if (textarea && textarea.plainText.length > 0) {
        textarea.setText("");
        return true;
      }
      return false;
    });

    return () => setResponder("base", null);
  }, [disabled, setResponder]);

  useKeyboard((key) => {
    if (disabled) return;
    if (!showMentionMenu || !isTopLayer("mention")) return;

    if(key.name === "escape") {
        key.preventDefault();
        closeMentionMenu();
    } else if (key.name === "tab") {
        key.preventDefault();
        if (mentionCandidates[mentionSelectedIndex]) handleMentionSelect(mentionSelectedIndex);
    } else if (key.name === "up") {
        key.preventDefault();
        setMentionSelectedIndex((currentIndex) => {
            const nextIndex = Math.max(0, currentIndex - 1);
            const scrollbox = mentionScrollRef.current;
            if (scrollbox && nextIndex < scrollbox.scrollTop) {
                scrollbox.scrollTo(nextIndex);
            }

            return nextIndex;
        })
    } else if (key.name === "down") {
        key.preventDefault();
        setMentionSelectedIndex((currentIndex) => {
            if(mentionCandidates.length === 0) {
                return 0;
            }
            const nextIndex = Math.min(mentionCandidates.length - 1, currentIndex + 1);
            const scrollbox = mentionScrollRef.current;
            if (scrollbox){
                const viewportHeight = scrollbox.viewport.height;
                const visibleEnd = scrollbox.scrollTop + viewportHeight - 1;

                if (nextIndex > visibleEnd) {
                    scrollbox.scrollTo(nextIndex - viewportHeight + 1);
                }
            }

            return nextIndex;
        })
    }
  })

  return (
    <box width="100%" alignItems="center">
      <box
        border={["left"]}
        borderColor={modeColor(mode, colors)}
        customBorderChars={{
          ...EmptyBorder,
          vertical: "┃",
          bottomLeft: "┗",
        }}
        width="100%"
      >
        <box
          position="relative"
          justifyContent="center"
          paddingX={2}
          paddingY={1}
          backgroundColor={colors.surface}
          width="100%"
          gap={1}
        >
          {showCommandMenu && (
            <box
              position="absolute"
              bottom="100%"
              left={0}
              width="100%"
              backgroundColor={colors.surface}
              zIndex={10}
            >
              <CommandMenu
                query={commandQuery}
                selectedIndex={selectedIndex}
                scrollRef={scrollRef as unknown as any}
                onSelect={setSelectedIndex}
                onExecute={handleCommandExecute}
              />
            </box>
          )}

          {!showCommandMenu && showMentionMenu && (
            <box
                position="absolute"
                bottom="100%"
                left={0}
                width="100%"
                backgroundColor={colors.surface}
                zIndex={10}
            >
                <FileMentionMenu
                    candidates={mentionCandidates}
                    selectedIndex={mentionSelectedIndex}
                    scrollRef={mentionScrollRef}
                    onSelect={setMentionSelectedIndex}
                    onExecute={handleMentionSelect}
                />
            </box>
          )}
          <textarea
            ref={textareaRef}
            placeholder={`Ask anything... "Fix a bug in the database"`}
            focused={!disabled && (isTopLayer("base") || isTopLayer("command") || isTopLayer("mention"))}
            keyBindings={TEXTAREA_KEY_BINDINGS}
            onContentChange={handleTextareaContentChange}
            onCursorChange={handleTextareaCursorChange}
          />
          <StatusBar usage={usage} />
        </box>
      </box>
    </box>
  );
}
