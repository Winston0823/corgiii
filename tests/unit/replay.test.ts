import { expect, it } from 'vitest';
import { makeSim, run } from '../helpers/sim';
import { ReplayPlayer, ReplayRecorder } from '../../src/game/debug/Replay';
import { emptyFrame } from '../../src/game/input/actions';

it('replaying recorded input frames reproduces the run exactly (same build/config)', async () => {
  const a = await makeSim('start');
  const rec = new ReplayRecorder('start', 'test');
  rec.start();
  const orig = a.step.bind(a);
  a.step = (f) => { rec.push(f); orig(f); };
  run(a, 6, (t) => ({ held: t < 2.5 ? ['push'] : t > 4 && t < 4.6 ? ['pump'] : [], steer: t > 2.5 && t < 3.5 ? 0.6 : 0 }));
  const data = JSON.parse(JSON.stringify(rec.stop()));

  const b = await makeSim(data.spawnId);
  const p = new ReplayPlayer(data);
  const f = emptyFrame();
  while (!p.done) b.step(p.next(f));
  expect(b.tick).toBe(a.tick);
  expect(b.board.com.toArray()).toEqual(a.board.com.toArray());
  expect(b.board.q.toArray()).toEqual(a.board.q.toArray());
  a.dispose();
  b.dispose();
});
