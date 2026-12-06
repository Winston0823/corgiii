import { expect, it } from 'vitest';
import { EventBus } from '../../src/game/core/EventBus';

it('EventBus delivers typed payloads and unsubscribes', () => {
  const bus = new EventBus<{ A: { n: number } }>();
  const got: number[] = [];
  const off = bus.on('A', (p) => got.push(p.n));
  bus.emit('A', { n: 1 });
  off();
  bus.emit('A', { n: 2 });
  expect(got).toEqual([1]);
});
