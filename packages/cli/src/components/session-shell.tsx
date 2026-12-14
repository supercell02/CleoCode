import { TextAttributes } from "@opentui/core";
import { Children, type ReactNode } from "react";
import { InputBar } from "./input-bar";
import type { StatusBarUsage } from "./status-bar";
import { Spinner } from "./spinner";
import { usePromptConfig } from "../providers/prompt-config";
type Props = {
  children: ReactNode;
  onSubmit: (text: string) => void;
  inputDisabled?: boolean;
  loading?: boolean;
  interruptible?: boolean;
  usage?: StatusBarUsage | null;
  /** Shown above the input bar (the write/command approval prompt). */
  approval?: ReactNode;
};

export function SessionShell({
  children,
  onSubmit,
  inputDisabled = false,
  interruptible = false,
  loading = false,
  usage,
  approval,
}: Props) {
  const { mode } = usePromptConfig();
  const normalizedChildren = Children.toArray(children).map((child, index) => {
    if (typeof child === "string" || typeof child === "number") {
      return <text key={`session-child-${index}`}>{child}</text>;
    }

    return child;
  });

  return (
    <box
      flexDirection="column"
      flexGrow={1}
      width="100%"
      height="100%"
      paddingY={1}
      paddingX={2}
      gap={1}
    >
      <scrollbox flexGrow={1} width="100%" stickyScroll stickyStart="bottom">
        <box>
          {normalizedChildren}
        </box>
      </scrollbox>
      {approval ? <box flexShrink={0}>{approval}</box> : null}
      <box flexShrink={0}>
        <InputBar onSubmit={onSubmit} disabled={inputDisabled} usage={usage} />
      </box>
      <box
        flexShrink={0}
        flexDirection="row"
        justifyContent="space-between"
        width="100%"
        height={1}
        gap={2}
        paddingLeft={1}
      >
        <box flexDirection="row" alignItems="center" gap={2}>
          {loading ? (
            <>
              <Spinner mode={mode} />
              {interruptible ? <text>esc to interrupt</text> : null}
            </>
          ) : null}
        </box>
        <box flexDirection="row" gap={1} flexShrink={0} marginLeft="auto">
          <text>tab</text>
          <text attributes={TextAttributes.DIM}>build/plan</text>
          <text>/agents</text>
          <text attributes={TextAttributes.DIM}>all modes</text>
        </box>
      </box>
    </box>
  );
}
