import { readdir, readFile } from 'node:fs/promises';
import { MAX_SOURCE_BYTES } from '../engine/runtime.ts';

// The host loads only trusted reference files. All model-supplied paths below
// address the per-generation map, never the host filesystem.
export const ENTRY = 'game.js';
export const RULES = 'RULES.md';
const MAX_DRAFTS = 12;
const MAX_READ_CHARS = 20_000;

export type WorkspaceCheckpoint = {
  get(path: string): string;
  snapshot(): Record<string, string>;
  restore(files: Readonly<Record<string, string>>): void;
};

export async function createWorkspace(existingSource?: string, existingRules?: string) {
  const docs = new URL('../../docs/engine.md', import.meta.url);
  const dir = new URL('../../examples/', import.meta.url);
  const examples = (await readdir(dir, { withFileTypes: true }))
    .filter(file => file.isFile() && /^[\w-]+\.js$/.test(file.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  const references = await Promise.all([
    readFile(docs, 'utf8').then(text => ['docs/engine.md', text] as const),
    ...examples.map(file => readFile(new URL(file.name, dir), 'utf8')
      .then(text => [`examples/${file.name}`, text] as const)),
  ]);
  const referenceFiles = new Map<string, string>(references);
  const drafts = new Map<string, string>();

  function get(path: string) {
    const text = drafts.get(path) ?? referenceFiles.get(path);
    if (text === undefined) {
      if (path === RULES) throw new Error('RULES.md is missing. Write the rules before submitting.');
      throw new Error('Virtual file not found. Use list to see available paths.');
    }
    return text;
  }

  function write(path: string, text: string) {
    if (path !== ENTRY && path !== RULES && !/^draft\/[\w-]+\.(?:js|txt)$/.test(path)) {
      throw new Error('Only game.js, RULES.md, and draft/<name>.js or draft/<name>.txt are writable.');
    }
    if (Buffer.byteLength(text) > MAX_SOURCE_BYTES) {
      throw new Error(`Virtual file exceeds ${MAX_SOURCE_BYTES / 1024} KiB.`);
    }
    if (!drafts.has(path) && drafts.size >= MAX_DRAFTS) throw new Error('Virtual workspace is full.');
    drafts.set(path, text);
    return `Saved ${path}.`;
  }

  function edit(path: string, oldText: string, newText: string) {
    const source = get(path);
    const first = source.indexOf(oldText);
    if (first < 0 || !oldText) throw new Error('Exact text not found.');
    if (source.indexOf(oldText, first + 1) >= 0) throw new Error('Exact text is not unique.');
    return write(path, source.slice(0, first) + newText + source.slice(first + oldText.length));
  }

  function list() {
    return [...referenceFiles.keys(), ...drafts.keys()].sort().join('\n');
  }

  function read(path: string, start = 1, count = 200) {
    const lines = get(path).split('\n');
    if (start > lines.length) throw new Error(`File only has ${lines.length} lines.`);
    let excerpt = '';
    for (let i = start - 1; i < Math.min(start - 1 + count, lines.length); i++) {
      const line = `${i + 1}: ${lines[i]}\n`;
      if (excerpt.length + line.length > MAX_READ_CHARS) {
        return excerpt + (excerpt ? `Read again starting at line ${i + 1}.` : `${line.slice(0, MAX_READ_CHARS)}\n[Line truncated]`);
      }
      excerpt += line;
    }
    return `Showing lines ${start}–${Math.min(start - 1 + count, lines.length)} of ${lines.length}.\n${excerpt}`;
  }

  function search(query: string, path?: string) {
    const needle = query.toLowerCase();
    const files = path === undefined ? [...referenceFiles, ...drafts] : [[path, get(path)]] as const;
    const matches: string[] = [];
    for (const [file, text] of files) {
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const index = lines[i].toLowerCase().indexOf(needle);
        if (index < 0) continue;
        if (matches.length === 60) return [...matches, '[More matches omitted]'].join('\n');
        matches.push(`${file}:${i + 1}: ${lines[i].slice(Math.max(0, index - 60), index + 200)}`);
      }
    }
    return matches.join('\n') || 'No matches.';
  }

  if (existingSource !== undefined) write(ENTRY, existingSource);
  if (existingRules !== undefined) write(RULES, existingRules);

  function snapshot() {
    return Object.fromEntries(drafts);
  }

  function restore(files: Readonly<Record<string, string>>) {
    // The host has already seeded the accepted revision's authoritative files.
    for (const [path, text] of Object.entries(files)) {
      if (!drafts.has(path)) write(path, text);
    }
  }

  return { get, read, write, edit, list, search, snapshot, restore };
}
