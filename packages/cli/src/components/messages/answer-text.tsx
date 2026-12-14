import { useMemo } from "react";
import { SyntaxStyle, TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/react";

import { useTheme } from "../../providers/theme";
import type { ThemeColors } from "../../providers/theme/theme";
import { fenceFiletype, splitCodeFences } from "../../lib/code-fences";
import {
    parseMarkdownBlocks,
    type InlineSpan,
    type MarkdownLine,
    type MarkdownTable,
} from "../../lib/inline-markdown";
import { layoutTable } from "../../lib/markdown-table";

/**
 * Highlight styles from the active theme for tree-sitter captures in fenced
 * code blocks (markdown captures too, for ```md blocks).
 */
export function buildSyntaxStyle(colors: ThemeColors): SyntaxStyle {
    return SyntaxStyle.fromStyles({
        default: {},
        conceal: { fg: colors.dimSeparator },
        "markup.heading": { fg: colors.primary, bold: true },
        "markup.strong": { bold: true },
        "markup.italic": { italic: true },
        "markup.strikethrough": { dim: true },
        "markup.raw": { fg: colors.success },
        "markup.raw.block": { fg: colors.success },
        "markup.quote": { fg: colors.thinking, italic: true },
        "markup.list": { fg: colors.primary },
        "markup.link": { fg: colors.info, underline: true },
        "markup.link.label": { fg: colors.info },
        "markup.link.url": { fg: colors.info, underline: true },
        keyword: { fg: colors.planMode, bold: true },
        "keyword.import": { fg: colors.planMode },
        string: { fg: colors.success },
        "string.special.url": { fg: colors.info, underline: true },
        comment: { fg: colors.dimSeparator, italic: true },
        number: { fg: colors.thinking },
        constant: { fg: colors.thinking },
        "constant.builtin": { fg: colors.thinking },
        boolean: { fg: colors.thinking },
        function: { fg: colors.info },
        "function.method": { fg: colors.info },
        "function.call": { fg: colors.info },
        type: { fg: colors.selection },
        "type.builtin": { fg: colors.selection },
        constructor: { fg: colors.selection },
        variable: {},
        property: { fg: colors.primary },
        operator: { fg: colors.dimSeparator },
        punctuation: { fg: colors.dimSeparator },
    });
}

type SpanBase = { fg?: string; bold?: boolean; italic?: boolean; underline?: boolean; dim?: boolean };

function Spans({ spans, colors, base }: { spans: InlineSpan[]; colors: ThemeColors; base?: SpanBase }) {
    return (
        <>
            {spans.map((span, i) => {
                let attributes = 0;
                if (span.bold || base?.bold) attributes |= TextAttributes.BOLD;
                if (span.italic || base?.italic) attributes |= TextAttributes.ITALIC;
                if (span.strike) attributes |= TextAttributes.STRIKETHROUGH;
                if (span.link || base?.underline) attributes |= TextAttributes.UNDERLINE;
                if (base?.dim) attributes |= TextAttributes.DIM;
                const fg = span.dim
                    ? colors.dimSeparator
                    : span.code
                      ? colors.success
                      : span.link
                        ? colors.info
                        : base?.fg;
                return (
                    <span key={i} fg={fg} attributes={attributes || undefined}>
                        {span.text}
                    </span>
                );
            })}
        </>
    );
}

/** # is bold + underlined, ## bold, ### and deeper bold in the default colour. */
function headingBase(level: number, colors: ThemeColors): SpanBase {
    return { bold: true, fg: level <= 2 ? colors.primary : undefined, underline: level === 1 };
}

/** One line's content (no quote bar): heading, list item, rule or text. */
function LineContent({ line, colors, base }: { line: Exclude<MarkdownLine, { kind: "quote" }>; colors: ThemeColors; base?: SpanBase }) {
    switch (line.kind) {
        case "heading":
            return <Spans spans={line.spans} colors={colors} base={{ ...base, ...headingBase(line.level, colors) }} />;
        case "bullet": {
            const done = line.task === "done";
            return (
                <>
                    <span>{"  ".repeat(line.indent)}</span>
                    <span fg={done ? colors.success : colors.primary}>{line.marker} </span>
                    <Spans spans={line.spans} colors={colors} base={done ? { ...base, dim: true } : base} />
                </>
            );
        }
        case "rule":
            return <span fg={colors.dimSeparator}>{"─".repeat(40)}</span>;
        default:
            return line.spans.length ? <Spans spans={line.spans} colors={colors} base={base} /> : <span> </span>;
    }
}

function Table({ table, colors, maxWidth }: { table: MarkdownTable; colors: ThemeColors; maxWidth: number }) {
    const lines = layoutTable(table, maxWidth);
    return (
        <box flexDirection="column">
            {lines.map((line, i) => (
                <text key={i}>
                    <Spans spans={line} colors={colors} />
                </text>
            ))}
        </box>
    );
}

/** Answer prose with markdown (headings, lists, tasks, quotes, tables, links…). */
function Prose({ text, colors, maxWidth }: { text: string; colors: ThemeColors; maxWidth: number }) {
    const blocks = useMemo(() => parseMarkdownBlocks(text), [text]);
    return (
        <box width="100%" flexDirection="column">
            {blocks.map((block, i) => {
                if (block.kind === "table") {
                    return <Table key={i} table={block.table} colors={colors} maxWidth={maxWidth} />;
                }
                const { line } = block;
                if (line.kind === "quote") {
                    return (
                        <text key={i}>
                            <span fg={colors.dimSeparator}>{"│ ".repeat(line.depth)}</span>
                            <LineContent line={line.inner} colors={colors} base={{ italic: true }} />
                        </text>
                    );
                }
                return (
                    <text key={i}>
                        <LineContent line={line} colors={colors} />
                    </text>
                );
            })}
        </box>
    );
}

/** Columns around an answer: session padding, the answer's own padding, scrollbar. */
const ANSWER_CHROME_COLUMNS = 12;

/**
 * The model's answer: prose with inline markdown (shows instantly), fenced code
 * blocks in a padded panel on the theme's surface colour with the language
 * as a dim label, highlighted for TypeScript / JavaScript.
 */
export function AnswerText({
    content,
    streaming = false,
    maxWidth,
}: {
    content: string;
    streaming?: boolean;
    /** Widest a table may be; defaults to the terminal width minus the chat's padding. */
    maxWidth?: number;
}) {
    const { colors } = useTheme();
    const { width: terminalWidth } = useTerminalDimensions();
    const tableWidth = maxWidth ?? Math.max(20, terminalWidth - ANSWER_CHROME_COLUMNS);
    const syntaxStyle = useMemo(() => buildSyntaxStyle(colors), [colors]);
    const segments = useMemo(() => splitCodeFences(content), [content]);
    return (
        <box width="100%" flexDirection="column" gap={1}>
            {segments.map((segment, index) =>
                segment.kind === "text" ? (
                    <Prose key={`t-${index}`} text={segment.text} colors={colors} maxWidth={tableWidth} />
                ) : (
                    <box
                        key={`c-${index}`}
                        width="100%"
                        flexDirection="column"
                        backgroundColor={colors.surface}
                        paddingX={2}
                        paddingY={1}
                    >
                        {segment.lang ? (
                            <text fg={colors.dimSeparator} attributes={TextAttributes.DIM}>
                                {segment.lang}
                            </text>
                        ) : null}
                        <code
                            content={segment.code}
                            filetype={fenceFiletype(segment.lang)}
                            syntaxStyle={syntaxStyle}
                            drawUnstyledText
                            streaming={streaming && !segment.closed}
                            width="100%"
                        />
                    </box>
                ),
            )}
        </box>
    );
}
