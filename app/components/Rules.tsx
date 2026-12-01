import { Fragment, type ReactNode } from 'react';

const inline = /\\([\\`*_!()[\]#~])|(`+)([^`\n]+)\2(?!`)|!?\[([^\]\n]*)\]\([^\n)]*\)|(\*\*\*|___|\*\*|__|\*|_)(?![\s*_])([^\n]*?\S)\5(?![*_])/g;
const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/;
const fence = /^ {0,3}(`{3,}|~{3,})\s*.*$/;
const item = /^( *)(?:([-+*])|(\d{1,9})[.)])[ \t]+(.*)$/;
const headings = ['h3', 'h4', 'h5', 'h6'] as const;

// Construct only known elements. Links and images contribute their labels, never URLs.
function renderInline(text: string, depth = 0): ReactNode {
  if (depth >= 4) return text;
  const nodes: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(inline)) {
    const offset = match.index;
    if (offset > end) nodes.push(text.slice(end, offset));
    const [source, escaped, ticks, code, label, emphasis, content] = match;
    if (escaped !== undefined) nodes.push(escaped);
    else if (ticks !== undefined) nodes.push(<code key={offset}>{code}</code>);
    else if (label !== undefined) nodes.push(<Fragment key={offset}>{renderInline(label, depth + 1)}</Fragment>);
    else {
      const children = renderInline(content, depth + 1);
      nodes.push(emphasis.length === 1 ? <em key={offset}>{children}</em>
        : <strong key={offset}>{emphasis.length === 3 ? <em>{children}</em> : children}</strong>);
    }
    end = offset + source.length;
  }
  if (!end) return text;
  if (end < text.length) nodes.push(text.slice(end));
  return nodes;
}

interface List {
  indent: number;
  line: number;
  start?: number;
  items: { text: string; line: number; children: List[] }[];
}

function renderList(list: List): ReactNode {
  const Tag = list.start === undefined ? 'ul' : 'ol';
  return <Tag key={list.line} start={list.start}>
    {list.items.map(({ text, line, children }) => <li key={line}>
      {renderInline(text)}
      {children.map(renderList)}
    </li>)}
  </Tag>;
}

export function Rules({ markdown, firstHeading = 3 }: { markdown: string; firstHeading?: 3 | 4 }) {
  const lines = markdown.split(/\r\n?|\n/);
  const blocks: Array<ReactNode | List> = [];
  const lists: List[] = [];
  const paragraph: string[] = [];

  function flushParagraph(index: number) {
    if (!paragraph.length) return;
    blocks.push(<p key={`p-${index}`}>{renderInline(paragraph.join('\n'))}</p>);
    paragraph.length = 0;
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line.trim()) {
      flushParagraph(index);
      continue;
    }
    const entry = item.exec(line);
    if (entry) {
      flushParagraph(index);
      const indent = entry[1].length;
      const start = entry[3] === undefined ? undefined : Number(entry[3]);
      while (lists.length) {
        const top = lists[lists.length - 1];
        if (top.indent < indent || (top.indent === indent && (top.start === undefined) === (start === undefined))) break;
        lists.pop();
      }
      const li = { text: entry[4], line: index, children: [] };
      const top = lists[lists.length - 1];
      if (top?.indent === indent) top.items.push(li);
      else {
        const list = { indent, start, line: index, items: [li] };
        if (top) top.items[top.items.length - 1].children.push(list);
        else blocks.push(list);
        lists.push(list);
      }
      continue;
    }
    lists.length = 0;
    const fenced = fence.exec(line);
    const headed = heading.exec(line);
    if (fenced) {
      flushParagraph(index);
      const start = index;
      const marker = fenced[1];
      const close = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`);
      const contents: string[] = [];
      while (++index < lines.length && !close.test(lines[index])) contents.push(lines[index]);
      blocks.push(<pre key={start}><code>{contents.join('\n')}</code></pre>);
    } else if (headed) {
      flushParagraph(index);
      const Tag = headings[Math.min(3, firstHeading - 3 + headed[1].length - 1)];
      blocks.push(<Tag key={index}>{renderInline(headed[2].replace(/[ \t]+#+$/, ''))}</Tag>);
    } else paragraph.push(line);
  }
  flushParagraph(lines.length);

  return <div className="space-y-3 wrap-anywhere text-sm leading-relaxed text-muted [&_h3]:font-semibold [&_h3]:text-ink [&_h4]:font-semibold [&_h4]:text-ink [&_h5]:font-semibold [&_h5]:text-ink [&_h6]:font-semibold [&_h6]:text-ink [&_ol]:list-decimal [&_strong]:text-ink [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:pl-5 [&_code]:font-mono [&_pre]:overflow-auto [&_pre]:rounded-md [&_pre]:bg-inset [&_pre]:p-3">
    {blocks.map(block => typeof block === 'object' && block !== null && 'items' in block ? renderList(block) : block)}
  </div>;
}
