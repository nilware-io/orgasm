/** Reading and printing: fmt is the only writer, and what it writes it reads back unchanged. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../src/syntax.ts';
import { format } from '../src/print.ts';
import { HEAD } from './helpers.ts';

const text = HEAD + `fn@k3f9 average<T, U>(T sum, n)
  note divides the sum
  let@abcd int a = (1 + 2) * 3
  var b = -a % 2 != 0 ? 1.5e3 : 0x1F
  b /= 2
  if a < 1 && !(a == 2) || true
    do print(a)
  elif a >= 3
    while true
      break
  else
    for i in 0 .. a
      continue
  let option<s32> m = some(\${ $0 + $1 }(1, 2))
  let f = \${ x, option<int> _y -> \${ z -> x - z } }
  return sum / to<T>(n)

fn void main()
  return
`;

test('fmt prints the examples as they are written', () => {
  const unit = parse(text);
  assert.deepEqual(unit.errors, []);
  assert.equal(format(unit), text);
});

test('fmt repairs spacing', () => {
  const unit = parse(HEAD + 'fn  main( )\n\n  let a=1+2\n  do  print( a )\n');
  assert.deepEqual(unit.errors, []);
  assert.equal(format(unit), HEAD + 'fn main()\n  let a = 1 + 2\n  do print(a)\n');
});

test('one syntax error does not hide the next function', () => {
  const unit = parse(HEAD + 'fn a()\n  let = 3\n\nfn b()\n  do (1\n\nfn main()\n  do print(1)\n');
  assert.deepEqual(unit.errors.map(e => [e.code, e.line]), [['syntax', 5], ['syntax', 8]]);
  assert.deepEqual(unit.fns.map(f => f.name), ['a', 'b', 'main']);
});

test('refused text', () => {
  for (const bad of ['fn main()\n   do print(1)\n', 'fn main()\n  do print(5u)\n', 'fn main()\n  let if = 1\n', 'fn main()\n',
    'fn main()\n  do 1 < 2 < 3\n', 'fn main()\n  else\n    do print(1)\n', 'fn main()\n\tdo print(1)\n', 'fn T(x)\n  do print(x)\n',
    'fn main()\n  let@k3f9 a = 1\n  let@k3f9 b = 1\n', 'fn main()\n  let option<option<int>> a = none\n'])
    assert.equal(parse(HEAD + bad).errors.length > 0, true, bad);
  assert.equal(parse('fn main()\n  do print(1)\n').errors[0].code, 'syntax');
});
