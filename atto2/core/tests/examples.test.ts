/** The programs in examples/: what they print, by hand where a person can say it, and that they are written the one way. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, format, parse, run } from '../src/index.ts';

const DIR = join(import.meta.dirname, '../examples');
const text = (name: string) => readFileSync(join(DIR, `${name}.atto`), 'utf8');
const lines = (name: string) => {
  const c = check(parse(text(name)));
  assert.deepEqual(c.errors, []);
  return run(c).lines;
};

const PRINTED: Record<string, string[]> = {
  same: ['true', 'false', 'true', 'false'],
  tour: ['8', '2.5', '1.5', '2.5', '2.5', '3.5', '3', '2470', '166', '120', '2432902008176640000'],
  clock: ['12', '34', '56', '0.52425927', '3.5', '3'],
  root: ['1.4142135', '1.414213562373095', '5'],
  curves: ['1', '0.84375', '0.5', '0.15625', '0', '1024', '0.125'],
  primes: ['2', '3', '5', '7', '11', '13', '17', '19', '168', '6857', '12'],
  mandelbrot: ['112233333344599433', '113333334467999654', '133334556799999996', '144558999999999999', '999999999999999996', '144558999999999999', '133334556799999996', '113333334467999654', '112233333344599433'],
};
for (const [name, want] of Object.entries(PRINTED)) test(`examples/${name}`, () => assert.deepEqual(lines(name), want));

/** The same formulas in the numbers of JavaScript, rounded to float at each step. */
test('examples/synth', () => {
  const f = Math.fround, want: number[] = [];
  const voice = (shape: (p: number) => number, freq: number) => {
    let phase = 0, low = 0;
    for (let i = 0; i < 12; i++) {
      low = f(low + f(f(shape(phase) - low) * 0.25));
      const x = f(f(3 * low) * f(1 - f(i / 12)));
      want.push(f(x / f(1 + Math.abs(x))));
      const next = f(phase + f(freq / 8000));
      phase = next < 1 ? next : f(next - 1);
    }
  };
  voice(p => f(f(2 * p) - 1), 440);
  voice(p => p < 0.5 ? 1 : -1, 1000);
  assert.deepEqual(lines('synth').map(l => f(Number(l))), want);
});

test('every example is written the one way, and only errors.atto has errors', () => {
  for (const file of readdirSync(DIR)) {
    const unit = parse(readFileSync(join(DIR, file), 'utf8'));
    assert.equal(format(unit), readFileSync(join(DIR, file), 'utf8'), file);
    assert.equal(check(unit).errors.length > 0, file === 'errors.atto', file);
  }
  assert.deepEqual(check(parse(text('errors'))).errors.map(e => e.code), ['no-fit', 'two-types', 'undecided', 'no-fit', 'not-possible', 'not-possible']);
});
