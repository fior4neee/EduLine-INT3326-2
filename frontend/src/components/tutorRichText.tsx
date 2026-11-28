import type { ReactNode } from "react";

// Renders the AI tutor's light formatting as React elements: paragraphs, "- "
// lists, **bold**, *italic*, __underline__. Nothing is ever parsed as HTML and
// there are no links, so whatever else the model writes stays escaped text.

// ***x*** first, then the two-character markers, then *x*. A single * inside a
// word or number (2*3*4) is left alone, so maths is not turned into italics.
const INLINE =
  /\*\*\*([^*\n]+?)\*\*\*|\*\*([^*\n]+?)\*\*|__([^_\n]+?)__|(?<![\p{L}\p{N}*])\*([^*\s][^*\n]*?)\*(?![\p{L}\p{N}*])/u;
const BULLET = /^\s*[-*•]\s+/;

function inline(text: string, key = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  let n = 0;
  for (let m = INLINE.exec(rest); m; m = INLINE.exec(rest)) {
    if (m.index > 0) out.push(rest.slice(0, m.index));
    const k = `${key}-${n++}`;
    const [, boldItalic, bold, underline, italic] = m;
    if (boldItalic !== undefined) {
      out.push(
        <strong key={k} className="font-semibold">
          <em>{inline(boldItalic, k)}</em>
        </strong>,
      );
    } else if (bold !== undefined) {
      out.push(
        <strong key={k} className="font-semibold text-slate-900">
          {inline(bold, k)}
        </strong>,
      );
    } else if (underline !== undefined) {
      out.push(
        <span key={k} className="underline decoration-violet-400 decoration-2 underline-offset-2">
          {inline(underline, k)}
        </span>,
      );
    } else {
      out.push(<em key={k}>{inline(italic, k)}</em>);
    }
    rest = rest.slice(m.index + m[0].length);
  }
  if (rest) out.push(rest);
  return out;
}

type Block = { kind: "p"; lines: string[] } | { kind: "ul"; items: string[] };

function blocks(text: string): Block[] {
  const out: Block[] = [];
  for (const line of text.split("\n")) {
    const last = out[out.length - 1];
    if (!line.trim()) {
      out.push({ kind: "p", lines: [] }); // blank line ends the block
    } else if (BULLET.test(line)) {
      const item = line.replace(BULLET, "");
      if (last?.kind === "ul") last.items.push(item);
      else out.push({ kind: "ul", items: [item] });
    } else if (last?.kind === "p") {
      last.lines.push(line.trim());
    } else {
      out.push({ kind: "p", lines: [line.trim()] });
    }
  }
  return out.filter((b) => (b.kind === "p" ? b.lines.length > 0 : true));
}

export default function TutorRichText({ text }: { text: string }) {
  return (
    <div className="space-y-2 leading-relaxed">
      {blocks(text).map((b, i) =>
        b.kind === "ul" ? (
          <ul key={i} className="list-disc space-y-1 pl-5 marker:text-violet-500">
            {b.items.map((item, j) => (
              <li key={j}>{inline(item, `${i}-${j}`)}</li>
            ))}
          </ul>
        ) : (
          <p key={i}>
            {b.lines.map((line, j) => (
              <span key={j}>
                {j > 0 && <br />}
                {inline(line, `${i}-${j}`)}
              </span>
            ))}
          </p>
        ),
      )}
    </div>
  );
}
