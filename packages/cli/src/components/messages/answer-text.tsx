import { useMemo } from "react";
import { SyntaxStyle, TextAttributes } from "@opentui/core";

import { useTheme } from "../../providers/theme";
import type { ThemeColors } from "../../providers/theme/theme";
import { fenceFiletype, splitCodeFences } from "../../lib/code-fences";
import { parseMarkdownLine, type InlineSpan } from "../../lib/inline-markdown";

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

function Spans({ spans, colors, base }: { spans: InlineSpan[]; colors: ThemeColors; base?: { fg?: string; bold?: boolean; italic?: boolean } }) {
    return (
        <>
            {spans.map((span, i) => {
                let attributes = 0;
                if (span.bold || base?.bold) attributes |= TextAttributes.BOLD;
                if (span.italic || base?.italic) attributes |= TextAttributes.ITALIC;
                if (span.strike) attributes |= TextAttributes.STRIKETHROUGH;
                if (span.link) attributes |= TextAttributes.UNDERLINE;
                const fg = span.code ? colors.success : span.link ? colors.info : base?.fg;
                return (
                    <span key={i} fg={fg} attributes={attributes || undefined}>
                        {span.text}
                    </span>
                );
            })}
        </>
    );
}

/** Answer prose with inline markdown (bold, italic, code, headings, lists…). */
function Prose({ text, colors }: { text: string; colors: ThemeColors }) {
    return (
        <box width="100%" flexDirection="column">
            {text.split("\n").map((raw, i) => {
                const line = parseMarkdownLine(raw);
                switch (line.kind) {
                    case "heading":
                        return (
                            <text key={i}>
                                <Spans spans={line.spans} colors={colors} base={{ fg: colors.primary, bold: true }} />
                            </text>
                        );
                    case "bullet":
                        return (
                            <text key={i}>
                                <span>{"  ".repeat(line.indent)}</span>
                                <span fg={colors.primary}>{line.marker} </span>
                                <Spans spans={line.spans} colors={colors} />
                            </text>
                        );
                    case "quote":
                        return (
                            <text key={i}>
                                <span fg={colors.dimSeparator}>│ </span>
                                <Spans spans={line.spans} colors={colors} base={{ italic: true }} />
                            </text>
                        );
                    case "rule":
                        return (
                            <text key={i} fg={colors.dimSeparator}>
                                {"─".repeat(40)}
                            </text>
                        );
                    default:
                        return (
                            <text key={i}>
                                {line.spans.length ? <Spans spans={line.spans} colors={colors} /> : " "}
                            </text>
                        );
                }
            })}
        </box>
    );
}

/**
 * The model's answer: prose with inline markdown (shows instantly), fenced code
 * blocks in a padded panel on the theme's surface colour with the language
 * as a dim label, highlighted for TypeScript / JavaScript.
 */
export function AnswerText({ content, streaming = false }: { content: string; streaming?: boolean }) {
    const { colors } = useTheme();
    const syntaxStyle = useMemo(() => buildSyntaxStyle(colors), [colors]);
    const segments = useMemo(() => splitCodeFences(content), [content]);
    return (
        <box width="100%" flexDirection="column" gap={1}>
            {segments.map((segment, index) =>
                segment.kind === "text" ? (
                    <Prose key={`t-${index}`} text={segment.text} colors={colors} />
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
