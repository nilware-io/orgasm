/**
 * Calls inside calls, language.md 5 and 11.4: nesting, recursion, limits, and that no order matters. Most of these
 * programs were found by a check from outside and were once refused, accepted or never finished.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checked, errors, look, needs, output } from './helpers.ts';
import { content } from './properties.ts';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const APPLY = 'fn apply(f, x)\n  return f(x)\n\n';
const codes = (text: string) => errors(text).map(e => e.split(' ')[0]);
const lines = (n: number, line: (i: number) => string) => Array.from({ length: n }, (_, i) => line(i)).join('');
/** Checks that `text` is done in few steps. The time grows with them. */
const soon = (text: string, most = 20_000) => assert.equal(checked(text).looks < most, true, `${checked(text).looks} looks`);

test('a function given a lambda in which it is called again is nesting and no recursion', () => {
  const text = APPLY + 'fn g(a)\n  return apply(${ x -> apply(${ y -> y + 1 }, 2) }, a)\n\nfn main()\n  do print(g(true))\n';
  assert.deepEqual(output(text), ['3']);
  assert.equal(look(text).functions.find(f => f.name === 'g')!.ok, true);
  assert.deepEqual(output(APPLY + 'fn g(f, a)\n  return apply(${ x -> apply(f, 2) }, a)\n\nfn main()\n  do print(g(${ s16 y -> y }, true))\n'), ['2']);
});

test('a number beside a call that waits takes the type which that call gives', () => {
  const g = APPLY + 'fn g(f)\n  return apply(${ x -> apply(${ y -> x }, true) div 3 }, f(true))\n\nfn main()\n  let s16 k = 100\n';
  assert.deepEqual(output(g + '  do print(g(${ z -> k }))\n'), ['33']);
  assert.deepEqual(output(g + '  do print(apply(${ w -> g(${ z -> k }) }, true))\n'), ['33']);
});

test('lambdas that need ever new types are refused soon', () => {
  const w = (body: string) => `fn main()\n  let int s = 1\n  let w = \${ ${body} }\n  do print(w(w, \${ $0 }, s))\n`;
  for (const body of ['f, g, n -> f(f, ${ g($0) }, n) + f(f, ${ g($0) }, n)', 'f, g, n -> f(f, ${ g($0) }, n) + f(f, ${ g($0) + 1 }, n)',
    'f, g, int n -> n <= 0 ? n : f(f, ${ int z -> g(z) }, n - 1) + f(f, ${ int z -> g(z) }, n - 1)', 'f, g, int n -> n <= 0 ? g(n) : (f(f, ${ u8 z -> g(z) }, n - 1) == f(f, ${ g($0) }, 1) ? n : n)']) {
    soon(w(body));
    assert.equal(codes(w(body)).length > 0, true);
  }
  assert.deepEqual(errors(w('f, g, n -> f(f, ${ g($0) }, n) + f(f, ${ g($0) }, n)')), ['endless | w(w, ${ $0 }, s))']);
});

test('lambdas that each use the two before them are read once for each type', () => {
  const fib = (n: number, first: string, head: string, rest: string) => `fn main()\n  let int s = 1\n${first}${lines(n - 1, i => `  let a${i + 2} = \${ ${head} -> x > 0 ? a${i + 1}(x) : a${i}(x) }\n`)}${rest}`;
  const whole = '  let a0 = ${ int x -> x }\n  let a1 = ${ int x -> x }\n', open = '  let a0 = ${ x -> x }\n  let a1 = ${ x -> x }\n';
  const number = '  let a0 = ${ int x -> 1 }\n  let a1 = ${ int x -> 2 }\n';
  const all: [string, string[]][] = [[fib(36, whole, 'int x', '  do print(a36(s))\n'), ['1']], [fib(150, whole, 'int x', '  do print(a150(s))\n'), ['1']],
    [fib(36, open, 'x', '  do print(a36(s))\n  do print(a36(2.5))\n'), ['1', '2.5']], [fib(36, number, 'int x', '  let float a = a36(s)\n  let u8 b = a36(s)\n  do print(a)\n  do print(b)\n'), ['2', '2']]];
  for (const [text, want] of all) {
    assert.deepEqual(output(text), want);
    soon(text);
  }
  assert.deepEqual(errors(fib(36, whole, 'int x', '  let float a = a36(s)\n')).length, 1);
});

test('the order of functions and lines does not decide what is too deep', () => {
  const mk = (n: number, uses: number[]) => `fn wrap(g)\n  return \${ int x -> g(x) + 1 }\n\nfn m0()\n  return \${ $0 + 1 }\n\n${lines(n, i => `fn m${i + 1}()\n  return wrap(m${i}())\n\n`)}`
    + uses.map(u => `fn use${u}(int x)\n  return m${u}()(x)\n\n`).join('') + `fn main()\n  do print(use${n}(1))\n`;
  assert.deepEqual(output(mk(70, [35, 70])), ['72']);
  assert.deepEqual(output(mk(70, [70, 35])), ['72']);
  const chain = (n: number, uses: number[]) => `fn main()\n  let int x = 1\n  let l0 = \${ $0 + 1 }\n${lines(n, i => `  let l${i + 1} = \${ l${i}($0) + 1 }\n`)}${uses.map(u => `  do print(l${u}(x))\n`).join('')}`;
  assert.deepEqual(output(chain(100, [50, 100])), ['52', '102']);
  assert.deepEqual(output(chain(100, [100, 50])), ['102', '52']);
  const deep = (uses: number[]) => errors(chain(270, uses)).filter(e => e.includes('l270(x)'));
  assert.deepEqual(deep([130, 270]), deep([270, 130]));
  assert.equal(deep([270, 130]).length, 1);
});

test('many calls that lead to each other, and many different calls, end with an error', () => {
  const kinds = ['s8', 'u8', 's16', 'u16', 's32', 'u32', 's64', 'u64', 'f32', 'f64'];
  const w = (n: number, k: number) => {
    const p = Array.from({ length: n }, (_, i) => `p${i}`), next = (t: string) => `f(f, n - 1, ${[...p.slice(1), `to<${t}>(1)`].join(', ')})`;
    return `fn main()\n  let int k = 1\n  let w = \${ f, int n, ${p.join(', ')} -> n <= 0 ? 0 : ${kinds.slice(0, k).map(next).join(' + ')} }\n  do print(w(w, ${['k', ...p.map(() => 'k')].join(', ')}))\n`;
  };
  assert.deepEqual(codes(w(2, 3)), []);
  assert.deepEqual(codes(w(4, 7)), ['endless']);
  const p = Array.from({ length: 6 }, (_, i) => `p${i}`), next = (i: number, t: string) => `a${i}(${[...p.slice(1), `to<${t}>(p0)`].join(', ')})`;
  const chain = lines(7, i => `  let a${i + 1} = \${ ${p.join(', ')} -> ${kinds.slice(0, 7).map(t => next(i, t)).join(' + ')} }\n`);
  assert.deepEqual(codes(`fn main()\n  let int k = 1\n  let a0 = \${ ${p.join(', ')} -> 1 }\n${chain}  do print(a7(${p.map(() => 'k').join(', ')}))\n`), ['limit']);
});

test('recursion of a lambda: the body it stands in, or what it gives by itself', () => {
  const run = (w: string, k: string, rest: string) => `fn main()\n  let w = \${ ${w} }\n  let int n = 2\n  let ${k} = 3\n${rest}`;
  const twice = (one: string) => `$1 <= 0 ? ${one} : $0($0, $1 - 1, $0($0, $1 - 1, $3, $3), 2)`;
  assert.deepEqual(output(run('$1 <= 0 ? 1 : $0($0, $1 - 1, $2)', 'int k', '  let float a = w(w, n, k)\n  let u8 b = w(w, n, k)\n  do print(a)\n  do print(b)\n')), ['1', '1']);
  assert.deepEqual(codes(run(twice('1'), 'int k', '  let float a = w(w, n, k, k)\n')), ['two-types']);
  assert.deepEqual(output(run(twice('1.0'), 'int k', '  let float a = w(w, n, k, k)\n  do print(a)\n')), ['1']);
  assert.deepEqual(output(run(twice('1'), 'int k', '  let int a = w(w, n, k, k)\n  do print(a)\n')), ['1']);
  const other = '$1 <= 0 ? 1 : $0($0, $1 - 1, to<int>($2)) / 2 == 0 ? 5 : 6';
  assert.deepEqual(output(run(other, 'float k', '  let float a = w(w, n, k)\n  let int b = w(w, n, k)\n  do print(a)\n  do print(b)\n')), ['6', '6']);
  assert.deepEqual(errors(run('$1 <= 0 ? 1 : $0($0, $1 - 1, $0($0, $1 - 1, $3, $3) * 3000000000, 2)', 'int k', '  let float a = w(w, n, k, k)\n')), ['no-fit | 3000000000, 2) }']);
  assert.deepEqual(errors(run('$1 <= 0 ? $0($0, $1 - 1, 300) : $0($0, $1 - 1, $2)', 'u8 k', '  let float a = w(w, n, k)\n')).map(e => e.split(' ')[0]), ['undecided']);
});

test('one mistake inside recursion gives one error', () => {
  const r = look('fn main()\n  let w = ${ $1 <= 0 ? 1 : $0($0, $1 - 1, $0($0, $1 - 1, $3, $3) % 2, 2) }\n  let int n = 1\n  let float k = 2.5\n  let float a = w(w, n, k, k)\n  do print(a)\n');
  assert.deepEqual(r.errors.map(e => [e.code, e.text]), [['not-possible', 'float has no %, that is the rest of div and for whole numbers']]);
});

test('a type name stays any type in comparisons, and in a lambda that nobody calls', () => {
  const main = '\nfn main()\n  do print(1)\n';
  assert.deepEqual(errors('fn T low<T>(T a, int k)\n  return a < k ? a : a\n' + main), ['two-types | a < k ? a : a']);
  assert.deepEqual(errors('fn bool two<T, U>(T a, U b)\n  return b < a\n' + main), ['two-types | b < a']);
  assert.deepEqual(errors('fn bool eq<T>(T a, option<int> k)\n  return a == k\n' + main), ['two-types | a == k']);
  assert.deepEqual(errors('fn bool far<T>(T a, b, int k)\n  return a < b && b < k\n' + main).length, 1);
  assert.deepEqual(errors('fn g<T>(T a)\n  let int k = 2\n  let w = ${ T y -> y + k }\n  return a\n' + main), ['two-types | y + k }']);
  assert.deepEqual(errors('fn g<T, U>(T a, U b)\n  let w = ${ T y -> y + b }\n  return a\n' + main), ['two-types | y + b }']);
  const fine = 'fn bool any<T>(T a, T b, option<T> c)\n  let w = ${ T y -> y == b }\n  return a == b || a == 3 || a == c\n';
  assert.deepEqual(errors(fine + main), []);
  assert.deepEqual(needs('fn bool less<T>(T a, T b)\n  return a < b\n' + main, 'less'), ['T < T']);
});

test('a lambda that calls itself inside a generic function', () => {
  const text = `fn rep(n, x)\n  let w = \${ $1 <= 0 ? $2 : $0($0, $1 - 1, $2 + 1) }\n  return w(w, n, x)\n\nfn main()\n  let u8 b = 250\n  do print(rep(3, 2.5))\n  do print(rep(3, b))\n`;
  assert.deepEqual(output(text), ['5.5', '253']);
  assert.deepEqual(needs(text, 'rep'), ['T1 <= 0', 'T1 - 1', 'T2 + 1']);
});

test('shuffled functions and steps give the same report', () => {
  for (const text of ['fn main()\n  let w = ${ f, g, n -> n <= 0 ? 1 : g(f, g, n - 1) + f(f, g, n) }\n  let v = ${ f, g, n -> n <= 0 ? 2.5 : f(f, g, n) }\n  let int n = 1\n  do print(w(w, v, n))\n  let float a = v(w, v, n)\n',
    'fn main()\n  let int s = 1\n  let u8 k = 2\n  let v = ${ f, g, n, p0, p1, p2, p3 -> n <= 0 ? n : (g(f, g, n - 1, p0, p3, 1, p1) == f(f, g, n - 1, p0, p1, p2, p3) ? 1 : 2) }\n'
    + '  let w = ${ f, g, n, p0, p1, p2, p3 -> n <= 0 ? p0 : (g(f, g, n - 1, p3, p0, p0, p1) == f(f, g, n - 1, p1, p3, p2, p0) ? 1 : 2) }\n  do print(v(v, w, s, k, 2.5, s, 1))\n  let int z = w(v, w, 2.5, s, 2.5, s, k)\n',
    APPLY + 'fn g(f, a)\n  return apply(${ x -> apply(f, x) }, a)\n\nfn main()\n  do print(g(${ g(${ $0 }, $0) }, 1))\n']) {
    const want = content(checked(text));
    for (let seed = 1; seed < 30; seed++) assert.equal(content(checked(text, seed)), want);
  }
});

test('a function given to itself and multiplied: an error, and no endless search', () => {
  const text = 'atto core 1\nunit demo\n\nfn g0(p0)\n  return p0 * p0(1)\n\nfn main()\n  let v = g0(g0)\n';
  assert.ok(codes(text).length > 0);
  assert.ok(codes(text).every(c => c !== 'limit'));
});

test('lambdas that get each other: neither the order of lines, nor names, nor another use decides', () => {
  const a = '  let a = ${ f, g, int n, x -> g(f, g, n - 1, 1) }\n', b = '  let b = ${ f, g, int n, x -> n <= 0 ? x : f(f, g, n - 1, 1) }\n';
  const uses = (one: string) => `  let float r = a(a, b, 3, k)\n  do print(r)\n  do print(b(a, b, 0, ${one}))\n`;
  for (const two of [a + b, b + a]) {
    assert.deepEqual(codes(`fn main()\n  let int k = 2\n${two}${uses('1')}`), ['two-types']);
    assert.deepEqual(output(`fn main()\n  let int k = 2\n${two.replaceAll('n - 1, 1)', 'n - 1, 1.0)')}${uses('1.0')}`), ['1', '1']);
  }
  const main = (one: string, more: string) => `fn main()\n  let f64 k = 0.5\n  let a = \${ f, g, int n, x -> n <= 0 ? x : g(f, g, n - 1, x) }\n  let b = \${ f, g, int n, x -> n <= 0 ? x : f(f, g, n - 1, ${one}) }\n  do print(a(a, b, 3, k))\n${more}`;
  const second = '  do print(a(a, b, 3, 2))\n';
  assert.deepEqual(codes(main('1', '')), ['two-types']);
  assert.deepEqual(codes(main('1', second)), ['two-types']);
  assert.deepEqual(output(main('to<f64>(1)', '')), ['1']);
  const named = (a: string, b: string, c: string) => `fn main()\n  let float kf = 1.25\n  let s16 r0 = ${a}(${a}, ${b}, ${c}, 0, kf)\n\nfn ${a}(af, bf, cf, int n, x)\n  return n <= 0 ? cf(af, bf, cf, n, x) : bf(af, bf, cf, n, x) < x ? 1 : 1\n
fn ${b}(af, bf, cf, n, x)\n  return x < \${ q -> q }(3) ? af(af, bf, cf, n, x) : \${ q -> q }(2.0)\n\nfn ${c}(af, bf, cf, int n, x)\n  return af(af, bf, cf, n, x)\n`;
  for (const [a, b, c] of [['a', 'b', 'c'], ['c', 'b', 'a'], ['b', 'c', 'a'], ['b', 'a', 'c']]) assert.deepEqual(codes(named(a, b, c)), ['two-types']);
});

test('only a call that leads back is recursion: any other call lets its use decide', () => {
  const text = (through: boolean) => `${through ? 'fn R go<R>(R x)\n  return x\n\n' : ''}fn main()\n  let f64 k = 2.5\n  let a = \${ f, int n, x -> n <= 0 ? x : f(f, n - 1, x) }
  let c = \${ f, y -> f(f, 2, (2 + 2)) * y }\n  let r = ${through ? 'go(c(a, k))' : 'c(a, k)'}\n  do print(r)\n`;
  for (const through of [false, true]) assert.deepEqual(output(text(through)), ['10']);
  const tree = 'fn fold(n, start, f)\n  var acc = start\n  for i in 0 .. n\n    acc = f(acc, i)\n  return acc\n\nfn main()\n  let walk = ${ self, int d, x -> d == 0 ? x : fold(2, 0, ${ a, _i -> a + self(self, d - 1, x) }) }\n  do print(walk(walk, 3, 0.5))\n';
  assert.deepEqual(output(tree), ['4']);
});

test('an error that all orders see stays an error', () => {
  const text = 'fn main()\n  let f64 k = 0.5\n  let a = ${ f, g, int n, x, y -> n <= 0 ? x + y : f(f, g, n - 1, x, y) * g(f, g, n - 1, x, y) }\n  let b = ${ f, g, int n, x, y -> n <= 0 ? y : g(f, g, n - 1, f(f, g, n - 1, 1, y), y) }\n  do print(a(a, b, 1, k, k))\n';
  assert.deepEqual(errors(text), ['two-types | x + y : f(f, g, n - 1, x, y) * g(f, g, n - 1, x, y) }']);
  assert.deepEqual(codes(text.replace('n - 1, 1, y)', 'n - 1, to<f64>(1), y)')), []);
});

test('a parameter that has nothing to do with a number does not keep it open', () => {
  const fix = 'fn fix(f)\n  let go = ${ self, x -> f(${ y -> self(self, y) }, x) }\n  return ${ x -> go(go, x) }\n\n';
  assert.deepEqual(output(fix + 'fn h(a)\n  return fix(${ rec, x -> x > 3 ? x : (x == 0 ? rec(5) : rec(x + 1)) })(0)\n\nfn main()\n  do print(h(true))\n'), ['5']);
  assert.deepEqual(output('fn h(int a, g)\n  let w = ${ f, int n, x -> n <= 0 ? 1 : f(f, n - 1, a) }\n  return w(w, 3, g(1))\n\nfn main()\n  let int k = 1\n  do print(h(k, ${ $0 }))\n'), ['1']);
});

test('a lone number in recursion through fix is an int, and the error stands at that number', () => {
  const text = (x: string) => `fn fix(f)\n  let go = \${ self, int n, x -> f(\${ m, y -> self(self, m, y) }, n, x) }\n  return \${ n, x -> go(go, n, x) }\n
fn main()\n  let s16 v = 3\n  do print(fix(\${ rec, n, s16 x -> n <= 0 ? x : rec(n - 1, ${x}) })(2, v))\n`;
  assert.deepEqual(errors(text('3')), ['two-types | 3) })(2, v))']);
  assert.deepEqual(output(text('to<s16>(3)')), ['3']);
});

test('a number that a use has to hold is in the list of needs', () => {
  const main = '\nfn main()\n  do print(1)\n';
  assert.deepEqual(needs('fn sel(bool c, a)\n  return c ? a : 300\n' + main, 'sel'), ['T1 holds 300']);
  assert.deepEqual(needs('fn T big<T>()\n  return 300\n' + main, 'big'), ['T holds 300']);
  assert.deepEqual(needs('fn add(a)\n  return a + 300\n' + main, 'add'), ['T1 + 300']);
  assert.deepEqual(needs('fn two(a)\n  let b = a + 300\n  return b < 5 ? b : 7\n' + main, 'two'), ['T1 + 300', 'T1 < 5', 'T1 holds 7']);
  assert.deepEqual(errors('fn sel(bool c, a)\n  return c ? a : 300\n\nfn main()\n  let u8 k = 1\n  do print(sel(true, k))\n'), ['no-fit | 300']);
});

test('a type name copied into a lambda inside a lambda stays any type', () => {
  const main = '\nfn main()\n  do print(1)\n';
  assert.deepEqual(errors('fn g<T>(T a, int k)\n  return ${ y -> ${ z -> y + k } }(a)\n' + main), ['two-types | y + k } }(a)']);
  assert.deepEqual(errors('fn g<T>(T a, int k)\n  let w = ${ y -> ${ z -> y + k } }\n  let v = w(a)\n  return a\n' + main), ['two-types | y + k } }']);
  assert.deepEqual(errors('fn g<T>(T a, int k)\n  return ${ y -> ${ z -> y == a } }(a)\n' + main), []);
});

test('a function whose result is only a number gives an int; a type or a type name changes that', () => {
  const text = (head: string) => `fn ${head}\n  return 1\n\nfn main()\n  let s16 k = 3\n  do print(k + h(true))\n`;
  assert.deepEqual(codes(text('h(a)')), ['two-types']);
  assert.deepEqual(output(text('T h<T>(a)')), ['4']);
  assert.deepEqual(output(text('s16 h(a)')), ['4']);
});

test('a function cannot give back a lambda that calls it: one error that says what works', () => {
  const r = look('fn gcd(int a)\n  return ${ int b -> b == 0 ? a : gcd(b)(a % b) }\n\nfn main()\n  do print(gcd(12)(9))\n');
  assert.deepEqual(r.errors.map(e => e.code), ['endless']);
  assert.match(r.errors[0].text, /calls gcd.*given to itself, as f\(f, x\)/);
  assert.deepEqual(output('fn main()\n  let gcd = ${ g, int a -> ${ int b -> b == 0 ? a : g(g, b)(a % b) } }\n  do print(gcd(gcd, 12)(9))\n'), ['3']);
  assert.deepEqual(codes('fn fact(n, k)\n  return n <= 1 ? k(1) : fact(n - 1, ${ r -> k(n * r) })\n\nfn main()\n  do print(fact(5, ${ $0 }))\n'), ['endless']);
});

test('two lambdas in one place: the command shows where each stands', () => {
  const body = 'fn cons(h, t)\n  return ${ _n, c -> c(h, t) }\n\nfn sum(l)\n  return l(0, ${ h, t -> h + sum(t) })\n\nfn main()\n  let nil = ${ n, _c -> n }\n  do print(sum(cons(1, cons(2, nil))))\n';
  assert.deepEqual(codes(body), ['two-types']);
  const folder = mkdtempSync(join(tmpdir(), 'atto-'));
  try {
    const file = join(folder, 'a.atto');
    writeFileSync(file, `atto core 1\nunit demo\n\n${body}`);
    const r = spawnSync(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), 'check', file], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stdout + r.stderr, /two-types: the lambda at 5:10 and the lambda at 11:13 for one value/);
  } finally { rmSync(folder, { recursive: true }); }
});

test('a program that never ends in small steps is refused in bounded work', () => {
  const g = (i: number) => `fn g${i + 1}(f, x)\n  return f(g${i}(f, x)) + g${i}(f, f(x))\n\n`;
  const text = 'fn g0(f, x)\n  return f(x)\n\n' + lines(14, g) + 'fn main()\n  do print(1)\n';
  assert.deepEqual([...new Set(codes(text))], ['limit']);
  // Its types grow at each step, and so do the ways to them. It once took a minute.
  const grows = ['fn g0(x0, x1, x2)',
    '  let v3 = ${ ff4w -> ff4w(ff4w, 3, (x2 + x2), x1(x0)) }(${ ff4, n5, x6, x7 -> n5 <= 0 ? (x7 ? x0 : x6) : (ff4(ff4, n5 - 1, ${ x10 -> x10 }(1), !x7) * ff4(ff4, n5 - 1, (x6 + x2), x7)) })',
    '  let v11 = v3',
    '  return ${ x12 -> ${ ff13w -> ff13w(ff13w, 2, ${ x28 -> x1 }(v11), (true ? x2 : 3)) }(${ ff13, int n14, x15, x16 -> n14 <= 0 ? v3 : (x15(x12) ? ff13(ff13, n14 - 1, ${ x18 -> ${ ff19w -> ff19w(ff19w, 1, ${ x23 -> 2 }(${ x24 -> none })) }(${ ff19, n20, x21 -> n20 <= 0 ? false : (x15(v3) ? ff19(ff19, n20 - 1, ${ x22 -> v3 }(x2)) : ff19(ff19, n20 - 1, (4 + x16))) }) }, ${ x25 -> v3 }(none)) : ${ x26 -> 2 }(x0)) }) }((${ x29 -> x0 }(1) + ${ x30 -> x30 }(4)))'].join('\n') + '\n';
  const r = checked(grows);
  assert.deepEqual(r.errors.map(e => e.code), ['limit']);
  assert.ok(r.looks < 600_000);
});
