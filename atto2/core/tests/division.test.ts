/**
 * Two signs for division, language.md 3 and 4: `/` divides fractions, `div` divides whole numbers and cuts off, `%` is
 * what `div` leaves. A number that moves to another place keeps its result, or it is an error.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checked, errors, look, needs, output, typeOf, HEAD } from './helpers.ts';
import { moves } from './properties.ts';
import { parse } from '../src/syntax.ts';
import { format } from '../src/print.ts';
import { program } from '../src/cpp.ts';

const main = (...lines: string[]) => `fn main()\n${lines.map(l => `  ${l}\n`).join('')}`;
const text = (body: string) => look(body).errors.map(e => e.text);

test('bare numbers: / is exact and gives a fraction, div and % cut off', () => {
  assert.deepEqual(output(main('do print(1/2)', 'do print(7 / 2)', 'do print(7 div 2)', 'do print(-7 div 2)', 'do print(7 div -2)', 'do print(-7 % 2)', 'do print(1/3 + 2/3)')),
    ['0.5', '3.5', '3', '-3', '-3', '-1', '1']);
  assert.deepEqual(typeOf(main('var a = 4 / 2', 'var b = 4 div 2', 'var c = 5 % 2'), 'main', 'a'), ['float']);
  assert.deepEqual(typeOf(main('var a = 4 / 2', 'var b = 4 div 2', 'var c = 5 % 2'), 'main', 'b'), ['int']);
});

test('the result of / is a fraction, also if it is whole', () => {
  assert.deepEqual(errors(main('let int a = 4 / 2')), ['no-fit | 4 / 2']);
  assert.deepEqual(text(main('let int a = 4 / 2')), ['2.0 does not fit in int; / gives a fraction, div cuts off']);
  assert.deepEqual(text(main('let half = 1 / 2', 'let int a = half + 1')), ['1.5 does not fit in int; / gives a fraction, div cuts off']);
  assert.deepEqual(text(main('let int a = 2.0')), ['2.0 does not fit in int']);
  assert.deepEqual(text(main('for i in 0 .. 10 / 2', '  do print(i)')), ['float is not a whole number type; / gives a fraction, div cuts off']);
});

test('the same number in five places', () => {
  const half = 'fn half(n)\n  return n / 2\n\nfn cut(n)\n  return n div 2\n\n';
  assert.deepEqual(output(half + main('let bits = 7', 'do print(bits / 2)', 'do print(bits div 2)')), ['3.5', '3']);
  assert.deepEqual(output(half + main('var bits = 7', 'do print(bits / 2)')), ['3.5']);
  assert.deepEqual(output(half + main('var bits = 7', 'do print(bits div 2)')), ['3']);
  assert.deepEqual(output(half + main('do print(half(7))', 'do print(cut(7))', 'let f = ${ $0 / 2 }', 'do print(f(7))')), ['3.5', '3', '3.5']);
  assert.deepEqual(output(half + main('let bits = 7', 'do print(half(bits))', 'do print(cut(bits))')), ['3.5', '3']);
});

test('one var cannot be both', () => {
  const both = look(main('var bits = 7', 'do print(bits / 2)', 'do print(bits div 2)'));
  assert.deepEqual(both.errors.map(e => [e.code, e.line]), [['not-possible', 7]]);
});

test('each error names the other sign', () => {
  const vars = ['let int n = 7', 'let float f = 2.5'];
  assert.deepEqual(text(main(...vars, 'let a = n / 2')), ['int has no /, that is for fractions; div cuts off, or convert to a fraction first']);
  assert.deepEqual(text(main(...vars, 'let a = f div 2')), ['float has no div, that is for whole numbers; / divides fractions']);
  assert.deepEqual(text(main(...vars, 'let a = f % 2')), ['float has no %, that is the rest of div and for whole numbers']);
  assert.deepEqual(errors(main(...vars, 'let a = n / f')), ['not-possible | n / f']);
  assert.deepEqual(text(main('let a = 7.5 div 2')), ['7.5 div 2 needs whole numbers; / divides fractions']);
  assert.deepEqual(text(main('let a = 4 / 2 div 2')), ['4 / 2 div 2 needs whole numbers; / divides fractions']);
  assert.deepEqual(text(main('let a = 7.5 % 2')), ['7.5 % 2 needs whole numbers']);
  assert.deepEqual(text(main('let a = true / 2')), ['bool has no /']);
  assert.deepEqual(text(main('let a = 7 div 0')), ['7 div 0 divides by zero']);
});

test('assignment forms', () => {
  assert.deepEqual(output(main('var int n = 17', 'n div= 3', 'do print(n)', 'n %= 3', 'do print(n)', 'var f = 3', 'f /= 2', 'do print(f)')), ['5', '2', '1.5']);
  assert.deepEqual(errors(main('var int n = 17', 'n /= 3')), ['not-possible | n /= 3']);
  assert.deepEqual(errors(main('var float f = 17', 'f div= 3')), ['not-possible | f div= 3']);
  assert.deepEqual(output(main('var int n = 1', 'n div= 0')), ['stopped: division by zero at demo:6']);
});

test('div has the rank of * / and %, and goes from the left', () => {
  assert.deepEqual(output(main('let int a = 7', 'do print(a * 3 div 2)', 'do print(a div 2 * 3)', 'do print(1 + a div 2)', 'do print(-a div 2)', 'do print(a div 2 % 2)', 'do print(100 div a div 2)')),
    ['10', '9', '4', '-3', '1', '7']);
});

test('what a function needs shows which one it is', () => {
  const f = 'fn f(a, b, c)\n  let x = a / 2\n  let y = b div 2\n  let z = c % 2\n  return true\n\n' + main('do print(f(1, 2, 3))');
  assert.deepEqual(needs(f, 'f'), ['T1 / 2', 'T2 div 2', 'T3 % 2']);
  assert.deepEqual(look(f).functions[0].instances[0].args, ['float', 'int', 'int']);
  assert.deepEqual(errors('fn half(n)\n  return n / 2\n\n' + main('let int k = 7', 'do print(half(k))')), ['not-possible | n / 2']);
  const t = 'fn average<T>(T sum, n)\n  return sum / to<T>(n)\n\n';
  assert.deepEqual(output(t + main('let u64 count = 4', 'do print(average(10, count))')), ['2.5']);
});

test('div is a word: no name, and written with one space', () => {
  assert.equal(parse(`${HEAD}fn main()\n  let div = 1\n`).errors[0].text, '`div` is a word of atto and cannot be a name');
  const unit = parse(`${HEAD}fn main()\n  var a=(7)div(2)\n  a div=2\n  a  div=  2\n`);
  assert.deepEqual(unit.errors, []);
  assert.equal(format(unit), `${HEAD}fn main()\n  var a = (7) div (2)\n  a div= 2\n  a div= 2\n`);
  assert.equal(parse(`${HEAD}fn main()\n  var a = 1\n  a div = 2\n`).errors.length, 1);
});

test('C++: only div and % can stop a program', () => {
  const cpp = program(checked(main('let int a = 7', 'let float f = 7', 'do print(a div 2)', 'do print(a % 2)', 'do print(f / 2)')));
  assert.match(cpp, /atto::div\(a_v, 2, "demo:7"\)/);
  assert.match(cpp, /atto::rem\(a_v, 2, "demo:8"\)/);
  assert.match(cpp, /atto::div\(f_v, 2\.0f\)/);
  assert.deepEqual(output(main('let float z = 0', 'do print(1 / z)')), ['inf']);
});

test('a number that moves keeps its result', () => {
  const { counts, failures } = moves(0, 1500);
  assert.deepEqual(failures, []);
  assert.ok(counts['places compared'] > 2000);
});
