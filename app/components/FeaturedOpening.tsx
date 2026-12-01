import Link from 'next/link';
import type { BoardView } from '../../shared/protocol';
import { publishedVariant } from '../../src/library';
import { publishedPreview } from '../../src/preview';
import styles from '../home.module.css';
import { Board } from './Board';

const roles = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight', P: 'pawn' } as const;
const backRank = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'] as const;
const pawns = ['P', 'P', 'P', 'P', 'P', 'P', 'P', 'P'] as const;
const example: BoardView = {
  width: 8,
  height: 8,
  pieces: ([
    [0, 1, 'b', backRank], [8, 1, 'b', pawns],
    [48, 0, 'w', pawns], [56, 0, 'w', backRank],
  ] as const).flatMap(([firstCell, seat, color, rank]) => rank.map((role, index) => ({
    cell: firstCell + index, seat, art: `lichess-cburnett/${color}${role}`, label: roles[role],
  }))),
};

function OpeningPosition({ view, title, id }: { view: BoardView; title: string; id?: string }) {
  return <>
    <div className={styles.openingHeader}>
      <h2 className={styles.openingTitle}>{title}</h2>
      {id && <Link className="button" href={`/variants/${encodeURIComponent(id)}`} aria-label={`View variant: ${title}`}>
        View variant <span aria-hidden="true">↗</span>
      </Link>}
    </div>
    <div className={styles.openingStage}>
      <div
        className={styles.boardWell}
        style={{ maxWidth: `calc(var(--opening-board-height) * ${view.width / view.height} + 22px)` }}
      >
        <Board view={{ ...view, status: undefined }} label={id ? `${title} opening board` : 'Example chess opening board'} seatNames={id ? undefined : ['White', 'Black']} />
      </div>
    </div>
  </>;
}

export async function FeaturedOpening({ variants }: { variants: readonly { id: string; title: string }[] }) {
  if (!variants.length) return <OpeningPosition view={example} title="Classic chess" />;

  for (const { id, title } of variants) {
    const variant = publishedVariant(id);
    if (!variant) continue;
    let view: BoardView;
    try {
      view = await publishedPreview(id, [String(variant.counts[0])]);
    } catch (error) {
      if (error instanceof Error && 'status' in error && error.status === 422) continue;
      break;
    }
    return <OpeningPosition view={view} title={title} id={id} />;
  }

  return <p className={styles.openingMessage}>No opening board is available right now. Choose a variant to see its details.</p>;
}
