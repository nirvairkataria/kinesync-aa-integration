type Rect = { x: number; y: number; width: number; height: number };

const SLOP = 6;

/** Which word a touch is over; words between the last one and it must be passed on the same row. */
export function pickSwipeWord(rects: (Rect | undefined)[], x: number, y: number, last: number, previousY: number | null) {
  const hit = rects.findIndex((rect) => rect && x >= rect.x - SLOP && x <= rect.x + rect.width + SLOP &&
    y >= rect.y - SLOP && y <= rect.y + rect.height + SLOP);
  if (hit <= last) return -1;
  if (hit === last + 1) return hit;
  // Skipping ahead: only along the row the finger is already moving on, so a
  // diagonal move down to the next row does not catch words from its far end.
  const row = rects[hit]!;
  const sameRow = (rect: Rect | undefined) => rect && Math.abs(rect.y - row.y) < row.height / 2;
  const onRow = previousY != null && previousY >= row.y - SLOP && previousY <= row.y + row.height + SLOP;
  for (let i = last + 1; i < hit; i++) if (!sameRow(rects[i])) return -1;
  return onRow ? hit : -1;
}

