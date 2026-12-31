/** A short run of every property. README.md has the commands and results of the long ones. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { damage, loosen, needs, order, passes, rings, search } from './properties.ts';
import { batch } from './differential.ts';

const RUNS = { order: () => order(0, 100, 5), needs: () => needs(0, 100), search: () => search(0, 5000), damage: () => damage(0, 150), loosen: () => loosen(0, 150), passes: () => passes(88, 40), rings: () => rings(0, 400) };

for (const [name, run] of Object.entries(RUNS)) test(name, () => {
  const { counts, failures } = run();
  assert.deepEqual(failures, []);
  assert.equal(counts.FAILED ?? 0, 0);
});

/** Seeds of the long runs that once failed: a second error at a wrong line, and a type left open. */
test('seeds that failed before', () => {
  for (const seed of [1300045, 1303151, 1500072, 1503662]) assert.deepEqual(damage(seed, 1).failures, []);
  for (const seed of [910657, 1101100, 1101842, 1600415, 1600647, 1601710, 1605439, 20002156, 20003936]) assert.deepEqual(passes(seed, 1).failures, []);
  assert.deepEqual(damage(30002157, 1).failures, []);
});

test('random programs: types as meant, and the same twice', () => {
  const a = batch(0, 60), b = batch(0, 60);
  assert.deepEqual(a.wrongTypes, []);
  assert.equal(a.plain, b.plain);
  assert.equal(a.accepted > 60, true);
});
