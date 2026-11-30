import { describe, expect, it } from '@jest/globals';
import { REORDER_OFFSET, reorderWithOffset } from './reorder';

// Applies writes to an in-memory sibling set that enforces a unique order
const siblings = (initial: Record<string, number>) => {
  const orders = new Map(Object.entries(initial));
  const writes: [string, number][] = [];

  const setOrder = (id: string, order: number) => {
    for (const [otherId, otherOrder] of orders) {
      if (otherId !== id && otherOrder === order)
        return Promise.reject(new Error(`order ${order} is taken`));
    }
    orders.set(id, order);
    writes.push([id, order]);
    return Promise.resolve();
  };

  return { orders, writes, setOrder };
};

describe('reorderWithOffset', () => {
  it('swaps two rows without a collision', async () => {
    const set = siblings({ a: 0, b: 1 });

    await reorderWithOffset(
      [
        { id: 'a', order: 1 },
        { id: 'b', order: 0 },
      ],
      set.setOrder,
    );

    expect(Object.fromEntries(set.orders)).toEqual({ a: 1, b: 0 });
    expect(set.writes).toEqual([
      ['a', 1 + REORDER_OFFSET],
      ['b', REORDER_OFFSET],
      ['a', 1],
      ['b', 0],
    ]);
  });

  it('rotates three rows without a collision', async () => {
    const set = siblings({ a: 0, b: 1, c: 2 });

    await reorderWithOffset(
      [
        { id: 'a', order: 1 },
        { id: 'b', order: 2 },
        { id: 'c', order: 0 },
      ],
      set.setOrder,
    );

    expect(Object.fromEntries(set.orders)).toEqual({ a: 1, b: 2, c: 0 });
  });

  it('leaves rows that are not moving alone', async () => {
    const set = siblings({ a: 0, b: 1, c: 2 });

    await reorderWithOffset(
      [
        { id: 'a', order: 2 },
        { id: 'c', order: 0 },
      ],
      set.setOrder,
    );

    expect(Object.fromEntries(set.orders)).toEqual({ a: 2, b: 1, c: 0 });
    expect(set.writes.map(([id]) => id)).not.toContain('b');
  });

  it('writes nothing for no moves', async () => {
    const set = siblings({ a: 0 });

    await reorderWithOffset([], set.setOrder);

    expect(set.writes).toEqual([]);
  });
});
