/**
 * Moves sibling rows to new orders under a unique (parent, order) key.
 *
 * READ BEFORE CHANGING: Postgres checks a non-deferrable unique index on every
 * statement, and Prisma can't declare one DEFERRABLE, so SET CONSTRAINTS won't
 * help. Writing a swap directly (a to 1 while b still holds 1) fails. Every
 * moving row is first parked at its target + REORDER_OFFSET, then written to
 * its target.
 *
 * The caller must delete removed rows before this and create new rows after
 * it, so every target order is free by the second pass. Targets must be
 * distinct.
 */
export const REORDER_OFFSET = 1_000_000;

export type ReorderMove = { id: string; order: number };

export async function reorderWithOffset(
  moves: readonly ReorderMove[],
  setOrder: (id: string, order: number) => Promise<unknown>,
): Promise<void> {
  for (const { id, order } of moves) await setOrder(id, order + REORDER_OFFSET);

  for (const { id, order } of moves) await setOrder(id, order);
}
