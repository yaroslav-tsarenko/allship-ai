export type MdInline = { type: "text"; value: string } | { type: "bold"; children: MdInline[] } | { type: "link"; href: string; children: MdInline[] } | { type: "break" };
export type MdParagraph = MdInline[];

const inlinePattern = /\*\*(.+?)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

export function safeHref(raw: string) {
  const value = raw.trim();
  if (/^mailto:[^\s@]+@[^\s@]+$/i.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function parseInline(text: string, allowBold = true): MdInline[] {
  const out: MdInline[] = [];
  let last = 0;
  const push = (value: string) => {
    if (!value) return;
    const prev = out[out.length - 1];
    if (prev?.type === "text") prev.value += value;
    else out.push({ type: "text", value });
  };
  for (const match of text.matchAll(new RegExp(inlinePattern.source, "g"))) {
    const [whole, bold, label, href, bare] = match;
    const at = match.index ?? 0;
    push(text.slice(last, at));
    last = at + whole.length;
    if (bold !== undefined) {
      if (allowBold) out.push({ type: "bold", children: parseInline(bold, false) });
      else push(whole);
    } else if (label !== undefined && href !== undefined) {
      const safe = safeHref(href);
      if (safe) out.push({ type: "link", href: safe, children: allowBold ? parseInline(label, true).filter((n) => n.type !== "link") : [{ type: "text", value: label }] });
      else push(label);
    } else if (bare !== undefined) {
      const safe = safeHref(bare);
      if (safe) out.push({ type: "link", href: safe, children: [{ type: "text", value: bare }] });
      else push(bare);
    }
  }
  push(text.slice(last));
  return out;
}

export function parseMarkdownLite(source: string): MdParagraph[] {
  return source
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((block) => block.split("\n").map((line) => line.trim()).filter(Boolean))
    .filter((lines) => lines.length > 0)
    .map((lines) => lines.flatMap((line, i) => (i === 0 ? parseInline(line) : [{ type: "break" } as MdInline, ...parseInline(line)])));
}

function inlineText(nodes: MdInline[]): string {
  return nodes
    .map((n) => {
      if (n.type === "text") return n.value;
      if (n.type === "break") return "\n";
      if (n.type === "bold") return inlineText(n.children);
      const label = inlineText(n.children);
      const plainHref = n.href.replace(/^mailto:/, "");
      return label === n.href || label === plainHref ? label : `${label} (${plainHref})`;
    })
    .join("");
}

export function markdownLiteToText(source: string) {
  return parseMarkdownLite(source).map(inlineText).join("\n\n");
}

export function firstNameOf(person: { firstName?: string | null; name?: string | null } | null | undefined) {
  const first = person?.firstName?.trim();
  if (first) return first.slice(0, 60);
  const fromName = person?.name?.trim().split(/\s+/)[0];
  if (!fromName || fromName.includes("@") || fromName.toLowerCase() === "deleted") return null;
  return fromName.slice(0, 60);
}

export function personalize(text: string, vars: { firstName?: string | null }) {
  const name = vars.firstName?.trim() || "there";
  return text.replace(/\{\{?\s*first_?name\s*\}\}?/gi, name);
}

export function greetingFor(firstName: string | null | undefined) {
  return `Hi ${firstName?.trim() || "there"},`;
}
