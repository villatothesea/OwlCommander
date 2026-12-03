import { Text, View } from "nsh";
import { t } from "../lang";
import { activeMonoFont, activeSansFont, tokens, uiFs, uiRadius } from "../state";
import { tip } from "./Tip";

export type MarkdownViewMode = "rendered" | "source";

export function isMarkdownFile(name?: string, ext?: string): boolean {
  const cleanExt = (ext ?? "").trim().replace(/^\./, "").toLowerCase();
  if (cleanExt === "md" || cleanExt === "markdown" || cleanExt === "mdx") {
    return true;
  }
  return Boolean(name && /\.(md|markdown|mdx)$/i.test(name.trim()));
}

export type MdInlineToken =
  | { kind: "text"; text: string }
  | { kind: "bold"; text: string }
  | { kind: "italic"; text: string }
  | { kind: "strike"; text: string }
  | { kind: "code"; text: string }
  | { kind: "math"; text: string }
  | { kind: "link"; text: string; url: string };

export type MdBlock =
  | { kind: "heading"; level: number; text: string }
  | { kind: "blockquote"; lines: string[] }
  | { kind: "code"; lang: string; lines: string[] }
  | { kind: "hr" }
  | {
      kind: "listItem";
      ordered: boolean;
      marker: string;
      indent: number;
      text: string;
    }
  | { kind: "paragraph"; text: string };

/** Lightweight single-pass inline Markdown tokenizer (bold, italic, code, links, math, strike). */
export function parseMarkdownInline(input: string): MdInlineToken[] {
  const out: MdInlineToken[] = [];
  if (!input) return out;

  const pattern =
    /(`[^`]+`|\\\((?:[^\\]|\\[^)])+\\\)|\\\[(?:[^\\]|\\[^\]])+\\\]|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*\n]+)\*|_([^_\n]+)_)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(input)) !== null) {
    if (match.index > lastIndex) {
      out.push({ kind: "text", text: input.slice(lastIndex, match.index) });
    }
    const full = match[0];
    if (full.startsWith("`") && full.endsWith("`")) {
      out.push({ kind: "code", text: full.slice(1, -1) });
    } else if (
      (full.startsWith("\\(") && full.endsWith("\\)")) ||
      (full.startsWith("\\[") && full.endsWith("\\]"))
    ) {
      out.push({ kind: "math", text: full.slice(2, -2).trim() });
    } else if (match[2] !== undefined && match[3] !== undefined) {
      out.push({ kind: "link", text: match[2], url: match[3] });
    } else if (match[4] !== undefined) {
      out.push({ kind: "bold", text: match[4] });
    } else if (match[5] !== undefined) {
      out.push({ kind: "bold", text: match[5] });
    } else if (match[6] !== undefined) {
      out.push({ kind: "strike", text: match[6] });
    } else if (match[7] !== undefined) {
      out.push({ kind: "italic", text: match[7] });
    } else if (match[8] !== undefined) {
      out.push({ kind: "italic", text: match[8] });
    } else {
      out.push({ kind: "text", text: full });
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < input.length) {
    out.push({ kind: "text", text: input.slice(lastIndex) });
  }
  return out;
}

/** Lightweight block-level Markdown parser for fast zero-dependency previews. */
export function parseMarkdownBlocks(rawLines: readonly string[]): MdBlock[] {
  const blocks: MdBlock[] = [];
  const total = rawLines.length;
  let i = 0;

  while (i < total) {
    const raw = rawLines[i] ?? "";
    const trimmed = raw.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block (``` or ~~~)
    const fenceMatch = raw.match(/^\s*(`{3,}|~{3,})\s*([A-Za-z0-9_+#.-]*)\s*$/);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      const lang = fenceMatch[2] ?? "";
      const codeLines: string[] = [];
      i++;
      while (i < total) {
        const cur = rawLines[i] ?? "";
        const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
        if (closeRe.test(cur)) {
          i++;
          break;
        }
        codeLines.push(cur);
        i++;
      }
      blocks.push({ kind: "code", lang, lines: codeLines });
      continue;
    }

    // Horizontal rule (---, ***, ___)
    if (/^(\s*[-*_]\s*){3,}$/.test(raw) && !/^\s*[-*+]\s+\S/.test(raw)) {
      blocks.push({ kind: "hr" });
      i++;
      continue;
    }

    // Heading (# .. ######)
    const headingMatch = raw.match(/^\s*(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (headingMatch) {
      blocks.push({
        kind: "heading",
        level: headingMatch[1].length,
        text: headingMatch[2],
      });
      i++;
      continue;
    }

    // Blockquote (> ...) — merge consecutive lines
    if (/^\s*>\s?/.test(raw)) {
      const qLines: string[] = [];
      while (i < total && /^\s*>\s?/.test(rawLines[i] ?? "")) {
        qLines.push((rawLines[i] ?? "").replace(/^\s*>\s?/, ""));
        i++;
      }
      blocks.push({ kind: "blockquote", lines: qLines });
      continue;
    }

    // Unordered list (- , * , + , including task checkboxes)
    const ulMatch = raw.match(/^(\s*)[-*+]\s+(.*)$/);
    if (ulMatch) {
      const indent = Math.min(3, Math.floor(ulMatch[1].length / 2));
      let itemText = ulMatch[2];
      let marker = "•";
      const chk = itemText.match(/^\[([ xX])\]\s+(.*)$/);
      if (chk) {
        marker = chk[1].toLowerCase() === "x" ? "☑" : "☐";
        itemText = chk[2];
      }
      blocks.push({
        kind: "listItem",
        ordered: false,
        marker,
        indent,
        text: itemText,
      });
      i++;
      continue;
    }

    // Ordered list (0. , 1. , etc.)
    const olMatch = raw.match(/^(\s*)(\d+)\.\s+(.*)$/);
    if (olMatch) {
      const indent = Math.min(3, Math.floor(olMatch[1].length / 2));
      blocks.push({
        kind: "listItem",
        ordered: true,
        marker: `${olMatch[2]}.`,
        indent,
        text: olMatch[3],
      });
      i++;
      continue;
    }

    // Paragraph — merge consecutive plain prose lines
    const paraLines: string[] = [trimmed];
    i++;
    while (i < total) {
      const next = rawLines[i] ?? "";
      const nextTrim = next.trim();
      if (
        !nextTrim ||
        /^\s*(`{3,}|~{3,})/.test(next) ||
        /^\s*#{1,6}\s+/.test(next) ||
        /^\s*>\s?/.test(next) ||
        /^\s*[-*+]\s+/.test(next) ||
        /^\s*\d+\.\s+/.test(next) ||
        /^(\s*[-*_]\s*){3,}$/.test(next)
      ) {
        break;
      }
      paraLines.push(nextTrim);
      i++;
    }
    blocks.push({ kind: "paragraph", text: paraLines.join(" ") });
  }

  return blocks;
}

function InlineRichText(props: {
  text: string;
  fontSize: number;
  lineHeight: number;
  baseWeight?: 400 | 600;
  baseColor?: () => string;
}) {
  const spans = parseMarkdownInline(props.text);
  const weight = props.baseWeight ?? 400;
  const color = () => props.baseColor?.() ?? tokens().text;
  const codeSize = Math.max(10, props.fontSize - 1);

  return (
    <Text
      style={{
        color: color(),
        fontFamily: activeSansFont(),
        fontSize: props.fontSize,
        lineHeight: props.lineHeight,
        fontWeight: weight,
      }}
    >
      {spans.map((sp) => {
        if (sp.kind === "bold") {
          return (
            <Text style={{ color: color(), fontWeight: 600 }}>
              {sp.text}
            </Text>
          );
        }
        if (sp.kind === "italic") {
          return (
            <Text style={{ color: color(), fontStyle: "italic", fontWeight: weight }}>
              {sp.text}
            </Text>
          );
        }
        if (sp.kind === "strike") {
          return (
            <Text
              style={{
                color: tokens().muted,
                textDecorationLine: "line-through",
                fontWeight: weight,
              }}
            >
              {sp.text}
            </Text>
          );
        }
        if (sp.kind === "code") {
          return (
            <Text
              style={{
                fontFamily: activeMonoFont(),
                fontSize: codeSize,
                color: tokens().text,
                backgroundColor: tokens().neutralPillBg,
                fontWeight: 400,
              }}
            >
              {` ${sp.text} `}
            </Text>
          );
        }
        if (sp.kind === "math") {
          return (
            <Text
              style={{
                fontFamily: activeMonoFont(),
                fontSize: codeSize,
                color: tokens().accent,
                fontWeight: 400,
              }}
            >
              {sp.text}
            </Text>
          );
        }
        if (sp.kind === "link") {
          return (
            <Text
              style={{
                color: tokens().accent,
                textDecorationLine: "underline",
                fontWeight: weight,
              }}
            >
              {sp.text}
            </Text>
          );
        }
        return sp.text;
      })}
    </Text>
  );
}

/** Compact Rendered | Source toggle pill for Markdown previews. */
export function MarkdownModeToggle(props: {
  mode: () => MarkdownViewMode;
  onChange: (next: MarkdownViewMode) => void;
}) {
  return (
    <View
      testID="markdown-mode-toggle"
      style={{
        height: 20,
        borderRadius: uiRadius(5),
        padding: 1,
        backgroundColor: tokens().chrome,
        borderWidth: 1,
        borderColor: tokens().border,
        flexDirection: "row",
        alignItems: "center",
        gap: 1,
        flexShrink: 0,
      }}
    >
      {(
        [
          { id: "rendered", label: "Rendered", tipText: "Formatted Markdown preview" },
          { id: "source", label: "Source", tipText: "Raw Markdown source with line numbers" },
        ] as const
      ).map((opt) => {
        const active = () => props.mode() === opt.id;
        return (
          <View
            onPress={() => props.onChange(opt.id)}
            role="button"
            accessibilityLabel={t(opt.label)}
            tooltip={tip(t(opt.tipText))}
            hoverStyle={{
              backgroundColor: active() ? tokens().raised : tokens().hover,
            }}
            style={{
              height: 16,
              borderRadius: uiRadius(4),
              paddingLeft: 6,
              paddingRight: 6,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: active() ? tokens().raised : "transparent",
              cursor: "pointer",
            }}
          >
            <Text
              style={{
                color: active() ? tokens().text : tokens().muted,
                fontFamily: activeSansFont(),
                fontSize: 10,
                fontWeight: active() ? 600 : 400,
                textAlignVertical: "center",
              }}
            >
              {t(opt.label)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function blockKey(b: MdBlock, idx: number): string {
  switch (b.kind) {
    case "heading":
      return `${idx}:h${b.level}:${b.text}`;
    case "blockquote":
      return `${idx}:q:${b.lines.join("\n")}`;
    case "code":
      return `${idx}:c:${b.lang}:${b.lines.join("\n")}`;
    case "hr":
      return `${idx}:hr`;
    case "listItem":
      return `${idx}:li:${b.indent}:${b.marker}:${b.text}`;
    case "paragraph":
      return `${idx}:p:${b.text}`;
  }
}

export function MarkdownPreview(props: {
  lines: () => readonly string[];
  comfortable?: boolean;
}) {
  const blocks = () => parseMarkdownBlocks(props.lines().slice(0, 200));
  const bodySize = () => (props.comfortable ? uiFs(13) : uiFs(12));
  const bodyLineH = () => Math.round(bodySize() * 1.55);

  const headingFontSize = (level: number) => {
    const bump = props.comfortable ? 1 : 0;
    if (level === 1) return uiFs(16 + bump);
    if (level === 2) return uiFs(14 + bump);
    if (level === 3) return uiFs(13 + bump);
    return uiFs(12 + bump);
  };

  return (
    <View
      testID="markdown-rendered-body"
      style={{
        paddingLeft: props.comfortable ? 14 : 12,
        paddingRight: props.comfortable ? 14 : 12,
        paddingTop: props.comfortable ? 12 : 10,
        paddingBottom: props.comfortable ? 14 : 12,
        gap: props.comfortable ? 9 : 7,
      }}
    >
      <Each of={blocks()} key={blockKey}>
        {(block) => {
          const b = block();
          if (b.kind === "heading") {
            const fs = headingFontSize(b.level);
            const lh = Math.round(fs * 1.35);
            const showRule = b.level <= 2;
            return (
              <View
                style={{
                  paddingTop: b.level === 1 ? 2 : 4,
                  paddingBottom: showRule ? 4 : 1,
                  borderBottomWidth: showRule ? 1 : 0,
                  borderBottomColor: tokens().border,
                }}
              >
                <InlineRichText
                  text={b.text}
                  fontSize={fs}
                  lineHeight={lh}
                  baseWeight={600}
                />
              </View>
            );
          }

          if (b.kind === "hr") {
            return (
              <View
                style={{
                  height: 1,
                  width: "100%",
                  backgroundColor: tokens().border,
                  marginTop: 4,
                  marginBottom: 4,
                }}
              />
            );
          }

          if (b.kind === "blockquote") {
            return (
              <View
                style={{
                  paddingLeft: 10,
                  paddingRight: 10,
                  paddingTop: 6,
                  paddingBottom: 6,
                  gap: 4,
                  backgroundColor: tokens().surface,
                  borderLeftWidth: 3,
                  borderLeftColor: tokens().accent,
                  borderRadius: uiRadius(4),
                }}
              >
                {b.lines.map((ln) => (
                  <InlineRichText
                    text={ln}
                    fontSize={bodySize()}
                    lineHeight={bodyLineH()}
                    baseWeight={400}
                    baseColor={() => tokens().muted}
                  />
                ))}
              </View>
            );
          }

          if (b.kind === "code") {
            return (
              <View
                style={{
                  backgroundColor: tokens().surface,
                  borderWidth: 1,
                  borderColor: tokens().border,
                  borderRadius: uiRadius(6),
                  overflow: "hidden",
                }}
              >
                <If when={Boolean(b.lang)}>
                  <View
                    style={{
                      paddingLeft: 8,
                      paddingRight: 8,
                      paddingTop: 3,
                      paddingBottom: 3,
                      backgroundColor: tokens().headerBg,
                      borderBottomWidth: 1,
                      borderBottomColor: tokens().border,
                    }}
                  >
                    <Text
                      style={{
                        color: tokens().muted,
                        fontFamily: activeMonoFont(),
                        fontSize: 10,
                        fontWeight: 600,
                      }}
                    >
                      {b.lang}
                    </Text>
                  </View>
                </If>
                <View style={{ padding: 8, gap: 2 }}>
                  {b.lines.map((ln) => (
                    <Text
                      style={{
                        color: tokens().text,
                        fontFamily: activeMonoFont(),
                        fontSize: 11,
                        lineHeight: 17,
                        fontWeight: 400,
                      }}
                    >
                      {ln || " "}
                    </Text>
                  ))}
                </View>
              </View>
            );
          }

          if (b.kind === "listItem") {
            return (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "flex-start",
                  paddingLeft: b.indent * 14,
                  gap: 6,
                }}
              >
                <Text
                  style={{
                    minWidth: b.ordered ? 18 : 12,
                    color: b.ordered ? tokens().muted : tokens().accent,
                    fontFamily: b.ordered ? activeMonoFont() : activeSansFont(),
                    fontSize: bodySize(),
                    lineHeight: bodyLineH(),
                    fontWeight: 400,
                    textAlign: b.ordered ? "right" : "center",
                    flexShrink: 0,
                  }}
                >
                  {b.marker}
                </Text>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <InlineRichText
                    text={b.text}
                    fontSize={bodySize()}
                    lineHeight={bodyLineH()}
                    baseWeight={400}
                  />
                </View>
              </View>
            );
          }

          return (
            <InlineRichText
              text={b.text}
              fontSize={bodySize()}
              lineHeight={bodyLineH()}
              baseWeight={400}
            />
          );
        }}
      </Each>
    </View>
  );
}
