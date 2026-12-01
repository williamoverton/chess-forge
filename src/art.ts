import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Catalogue = { id: string; pieces: Record<string, string> }[];

// The vendored index maps catalogue keys to their concrete, already-colored SVGs.
const catalogue: Catalogue = JSON.parse(readFileSync(resolve('public/art/gallery-index.json'), 'utf8'));

export const art: Record<string, string> = Object.create(null);
for (const { id, pieces } of catalogue) {
  for (const [key, file] of Object.entries(pieces)) {
    art[`${id}/${key}`] = `/art/sets/${id}/${file}`;
  }
}
