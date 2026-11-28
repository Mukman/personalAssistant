import { Fragment, type ReactNode } from "react";

/**
 * Tiny, safe formatter for AI replies: code blocks, `inline code`, **bold**,
 * headings and bullet points. Builds React elements (never raw HTML).
 */
function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    out.push(
      tok.startsWith("`") ? (
        <code key={`${keyBase}-${i++}`}>{tok.slice(1, -1)}</code>
      ) : (
        <strong key={`${keyBase}-${i++}`}>{tok.slice(2, -2)}</strong>
      ),
    );
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function FormattedText({ text }: { text: string }) {
  const blocks = text.split(/```/);
  return (
    <div className="formatted">
      {blocks.map((block, bi) => {
        if (bi % 2 === 1) {
          const code = block.replace(/^[\w+-]*\n/, "");
          return <pre key={bi}>{code.replace(/\n$/, "")}</pre>;
        }
        return block.split("\n").map((line, li) => {
          const key = `${bi}-${li}`;
          const heading = line.match(/^#{1,6}\s+(.*)/);
          if (heading) return <p key={key} className="h">{inline(heading[1], key)}</p>;
          const bullet = line.match(/^\s*[-*•]\s+(.*)/);
          if (bullet) return <p key={key} className="li">• {inline(bullet[1], key)}</p>;
          if (!line.trim()) return <Fragment key={key}>{li > 0 && <div className="gap" />}</Fragment>;
          return <p key={key}>{inline(line, key)}</p>;
        });
      })}
    </div>
  );
}
