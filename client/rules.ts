const inline = /\\([\\`*_!()[\]#~])|(`+)([^`\n]+)\2(?!`)|!?\[([^\]\n]*)\]\([^\n)]*\)|(\*\*\*|___|\*\*|__|\*|_)(?![\s*_])([^\n]*?\S)\5(?![*_])/g;
const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/;
const fence = /^ {0,3}(`{3,}|~{3,})\s*.*$/;
const item = /^( *)(?:([-+*])|(\d{1,9})[.)])[ \t]+(.*)$/;
const rendered = new WeakMap<HTMLElement, string>();

// Construct only known elements. Link and image syntax contributes its label, never a URL.
function appendInline(parent: HTMLElement, text: string, depth = 0) {
  if (depth >= 4) {
    parent.append(text);
    return;
  }
  let end = 0;
  for (const match of text.matchAll(inline)) {
    const offset = match.index!;
    if (offset > end) parent.append(text.slice(end, offset));
    const [source, escaped, ticks, code, label, emphasis, content] = match;
    if (escaped !== undefined) parent.append(escaped);
    else if (ticks !== undefined) {
      const node = document.createElement('code');
      node.textContent = code;
      parent.append(node);
    } else if (label !== undefined) appendInline(parent, label, depth + 1);
    else {
      const outer = document.createElement(emphasis.length === 1 ? 'em' : 'strong');
      if (emphasis.length === 3) {
        const inner = document.createElement('em');
        appendInline(inner, content, depth + 1);
        outer.append(inner);
      } else appendInline(outer, content, depth + 1);
      parent.append(outer);
    }
    end = offset + source.length;
  }
  if (end < text.length) parent.append(text.slice(end));
}

interface ListLevel {
  indent: number;
  ordered: boolean;
  node: HTMLOListElement | HTMLUListElement;
  last: HTMLLIElement;
}

export function renderRules(container: HTMLElement, markdown: string, firstHeading: 3 | 4 = 3) {
  if (rendered.get(container) === markdown) return;
  const blocks = document.createDocumentFragment();
  const lines = markdown.split(/\r\n?|\n/);
  const paragraph: string[] = [];
  const lists: ListLevel[] = [];
  function flushParagraph() {
    if (!paragraph.length) return;
    const node = document.createElement('p');
    appendInline(node, paragraph.join('\n'));
    blocks.append(node);
    paragraph.length = 0;
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line.trim()) {
      flushParagraph();
      continue;
    }
    const entry = item.exec(line);
    if (entry) {
      flushParagraph();
      const indent = entry[1].length;
      const ordered = entry[3] !== undefined;
      while (lists.length) {
        const top = lists[lists.length - 1];
        if (top.indent < indent || (top.indent === indent && top.ordered === ordered)) break;
        lists.pop();
      }
      const li = document.createElement('li');
      appendInline(li, entry[4]);
      const top = lists[lists.length - 1];
      if (top?.indent === indent) {
        top.node.append(li);
        top.last = li;
      } else {
        const node = ordered ? document.createElement('ol') : document.createElement('ul');
        if (node instanceof HTMLOListElement) node.start = Number(entry[3]);
        node.append(li);
        (top?.last ?? blocks).append(node);
        lists.push({ indent, ordered, node, last: li });
      }
      continue;
    }
    lists.length = 0;
    const fenced = fence.exec(line);
    const headed = heading.exec(line);
    if (fenced) {
      flushParagraph();
      const marker = fenced[1];
      const close = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`);
      const contents: string[] = [];
      while (++index < lines.length && !close.test(lines[index])) contents.push(lines[index]);
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = contents.join('\n');
      pre.append(code);
      blocks.append(pre);
    } else if (headed) {
      flushParagraph();
      const node = document.createElement(`h${Math.min(6, firstHeading + headed[1].length - 1)}`);
      appendInline(node, headed[2].replace(/[ \t]+#+$/, ''));
      blocks.append(node);
    } else paragraph.push(line);
  }
  flushParagraph();
  container.replaceChildren(blocks);
  rendered.set(container, markdown);
}

export function downloadRules(markdown: string) {
  const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'RULES.md';
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
