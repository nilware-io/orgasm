/** The library as a view uses it: the report, files with errors, the time budget, and what an edit changed. language.md 11.7 and 15. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { changes, check, format, parse, program, report, run, type Report, type Tree } from '../src/index.ts';
import { loses } from '../src/number.ts';
import { convert } from '../src/run.ts';
import { HEAD, look } from './helpers.ts';
import { typing } from './properties.ts';

const SRC = join(import.meta.dirname, '../src');
const fn = (r: Report, name: string) => r.functions.find(f => f.name === name)!;
const shape = (t: Tree): string => t.of.length ? `${t.label}[${t.of.map(shape).join(' ')}]` : t.label;

test('the library uses nothing of Node and nothing of a browser', () => {
  const seen = new Set<string>(), todo = ['index.ts'];
  while (todo.length) {
    const file = todo.pop()!, text = readFileSync(join(SRC, file), 'utf8'), code = text.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    seen.add(file);
    for (const [, from] of code.matchAll(/(?:from|import\()\s*'([^']+)'/g)) {
      assert.match(from, /^\.\/\w+\.ts$/, `${file} takes ${from}`);
      if (!seen.has(from.slice(2))) todo.push(from.slice(2));
    }
    assert.doesNotMatch(code, /\b(process|Buffer|require|globalThis|window|document|setTimeout|performance|console)\b/, file);
  }
  assert.deepEqual(readdirSync(SRC).filter(f => !seen.has(f)), ['cli.ts']);
});

test('trees: each expression with its place in the line, and what its names stand for', () => {
  const f = fn(look('fn f(x, int k)\n  if x < 1\n    return to<T>(k)\n  elif !(x == 2)\n    return ${ $0 * x }(3)\n  for i in 0 .. k + 1\n    do print(i)\n  return x\n'.replace('fn f(', 'fn f<T>(')), 'f'), [choice, , call, loop] = f.lines;
  assert.equal(choice.text, 'if x < 1; elif !(x == 2)');
  assert.deepEqual(choice.values.map(shape), ['<[x 1]', '![( )[==[x 2]]]']);
  const [, second] = choice.values;
  assert.equal(choice.text.slice(second.from, second.to), '!(x == 2)');
  assert.deepEqual([choice.arms, choice.reads, choice.changes], [2, ['f#1', 'f#2'], []]);
  const lambda = call.values[0].of[0], pin = lambda.of[0].of[0];
  assert.deepEqual([lambda.kind, pin.label, pin.ref, lambda.of[0].of[1].ref], ['lambda', '$0', lambda.node, 'f#1']);
  assert.deepEqual(loop.values.map(shape), ['0', '+[k 1]']);
  assert.deepEqual([loop.name, loop.reads], ['i', ['f#2']]);
});

test('types: once with everything open, once for each use, and conversions', () => {
  const r = look(`fn average<T>(T sum, n)
  return sum / to<T>(n)

fn main()
  let u64 count = 4
  let float a = average(10, count)
  let f64 b = average(10, to<u8>(count))
`), f = fn(r, 'average');
  assert.deepEqual(f.params.map(p => p.type), ['T', 'T1']);
  assert.deepEqual(f.open, [{ name: 'T', fits: 'fraction' }, { name: 'T1', fits: 'number' }]);
  assert.deepEqual(f.needs.map(n => [n.text, n.line, n.column, n.ports]), [['T / T', 5, 10, ['average#1', 'average#0']], ['to<T>(T1)', 5, 16, ['average#1', 'average#2', 'average#0']]]);
  assert.deepEqual(f.conversions.map(c => [c.from, c.to, c.loses]), [['T1', 'T', undefined]]);
  assert.deepEqual(f.instances.map(i => [i.args.join(), i.conversions[0].loses]).sort(), [['f64,u8', false], ['float,u64', true]]);
  assert.deepEqual(fn(r, 'main').instances[0].conversions.map(c => [c.from, c.to, c.loses]), [['u64', 'u8', true]]);
  const node = f.lines[0].values[0].node;
  assert.deepEqual(f.instances.map(i => i.places.find(p => p.node === node)!.type).sort(), ['f64', 'float']);
  assert.equal(f.places.find(p => p.node === node)!.type, 'T');
});

test('each use knows who calls it', () => {
  const r = look('fn same(x)\n  return x == 3\n\nfn main()\n  do print(same(5))\n  do print(same(6))\n  do print(same(2.0))\n'), f = fn(r, 'same');
  assert.deepEqual(f.instances.map(i => [i.args[0], i.callers.length]).sort(), [['float', 1], ['int', 2]]);
  assert.deepEqual(f.open, [{ name: 'T1', fits: 'number or option' }]);
  assert.deepEqual(r.main, { node: 'main#0', id: 'i1' });
  for (const i of f.instances) for (const c of i.callers) assert.deepEqual(fn(r, 'main').instances[0].calls.find(x => x.node === c.node)!.to, { node: f.node, id: i.id });
});

test('a need in a called function has the way to it', () => {
  const r = look('fn inner(x)\n  return x div 2\n\nfn outer(a, b)\n  return b ? inner(a) : 1\n\nfn main()\n  do print(1)\n'), f = fn(r, 'outer');
  assert.deepEqual(f.needs.map(n => [n.text, n.line, n.trail.map(t => [t.line, t.column]), n.ports]), [['T1 div 2', 5, [[8, 14]], ['outer#1', 'outer#0']], ['T1 holds 1', 8, [], ['outer#1', 'outer#0']]]);
  assert.deepEqual(f.open, [{ name: 'T1', fits: 'whole number' }]);
  assert.deepEqual(f.params.map(p => p.type), ['T1', 'bool']);
});

test('lambdas: what they need by themselves, with the names of their function', () => {
  const r = look(`fn f<T>(T a, b)
  let g = \${ x -> \${ y -> x * y + a } }
  let half = \${ $0 / 2 }
  return half(b)

fn main()
  do print(f(1, 3))
`), [outer, inner, half] = r.lambdas;
  assert.deepEqual(r.lambdas.map(l => l.in), ['f#0', 'f#0', 'f#0']);
  assert.deepEqual([outer, inner].map(l => l.params.map(p => [p.name, p.type])), [[['x', 'T2']], [['y', 'T']]]);
  assert.deepEqual(inner.needs.map(n => n.text), ['T + T', 'T * T']);
  assert.deepEqual([half.params[0].name, half.open.map(o => o.fits), half.needs.map(n => n.text.replace(/T\d/, 'T'))], ['$0', ['fraction'], ['T / 2']]);
  assert.deepEqual(half.instances.map(i => [i.args, i.result, i.callers.length]), [[['float'], 'float', 1]]);
  assert.deepEqual(inner.copies, [outer.params[0].node, 'f#1']);
});

test('wires: read, assigned, both, and functions', () => {
  const r = look('fn one()\n  return 1\n\nfn main()\n  var a = one()\n  a += 2\n  a = a * 2\n  do print(a)\n'), m = fn(r, 'main');
  assert.deepEqual(m.wires.map(w => w.kind), ['function', 'update', 'assign', 'assign', 'value', 'value']);
  assert.deepEqual(m.wires.filter(w => w.kind === 'update').map(w => [w.from, w.to]), [[m.lines[0].node, m.lines[1].node]]);
});

test('a line that cannot be read stays as a line, and the rest keeps its types', () => {
  const r = look(`fn f(x)
  let int a = 2
  let b = a +
  if a > 1
  elif (
    let c = a
  else
    do print(b)
  return a * x

fn main()
  do print(f(1))
`), f = fn(r, 'f');
  assert.deepEqual(r.errors.map(e => [e.code, e.line, e.node]), [['syntax', 6, 'f#4'], ['syntax', 7, 'f#0'], ['syntax', 8, 'f#9']]);
  assert.deepEqual(f.lines.map(l => [l.kind, l.text]), [['let', 'let int a = 2'], ['bad', 'let b = a +'], ['if', 'if a > 1'], ['bad', 'elif ('], ['let', 'let c = a'], ['bad', 'else'], ['do', 'do print(b)'], ['return', 'return a * x']]);
  assert.equal(f.places.find(p => p.name === 'c')!.type, 'int');
  assert.deepEqual([f.ok, f.params[0].type, f.result], [false, 'int', 'int']);
  assert.equal(f.wires.filter(w => w.from === f.lines[1].node).length, 1);
  assert.equal(fn(r, 'main').ok, true);
});

test('a report for any text', () => {
  const read = (text: string) => report(check(parse(text)));
  for (const text of ['', '\n', 'fn', 'atto core 1', 'atto core 1\nunit x\n', 'hello\nworld\n', '\u0000', HEAD + 'fn main(', HEAD + '  do print(1)\n']) assert.equal(read(text).version, 1);
  assert.deepEqual(read('atto core 1\nunit\n\nfn main()\n  do print(1)\n').functions.map(f => [f.name, f.ok]), [['main', true]]);
  assert.deepEqual(read('fn main()\n  do print(1)\n').functions.map(f => f.lines[0].line), [2]);
  assert.equal(read('fn main()\n  do print(1)\n').errors.length, 1);
});

test('a check ends when its time is over, and says so', () => {
  const g = (i: number) => `fn g${i + 1}(f, x)\n  return f(g${i}(f, x)) + g${i}(f, f(x))\n\n`;
  const text = `${HEAD}fn first(int a)\n  return a\n\nfn g0(f, x)\n  return f(x)\n\n${Array.from({ length: 14 }, (_, i) => g(i)).join('')}fn main()\n  do print(g14(\${ $0 + 1 }, 1))\n`;
  const unit = parse(text), start = Date.now(), c = check(unit, { milliseconds: 50 }), time = Date.now() - start, r = report(c);
  assert.ok(time < 1000, `${time} ms`);
  assert.equal(r.stopped, true);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.functions.map(f => f.lines.length > 0), r.functions.map(() => true));
  assert.deepEqual([fn(r, 'first').params[0].type, fn(r, 'first').result], ['int', 'int']);
  assert.throws(() => run(c));
  assert.throws(() => program(c));
  const none = report(check(parse(`${HEAD}fn a<T>(T x, int y)\n  return x\n\nfn main()\n  do print(1)\n`), { milliseconds: -1 }));
  assert.deepEqual([none.stopped, none.functions.map(f => f.params.map(p => p.type)), none.main], [true, [['T', 'int'], []], undefined]);
  const all = report(check(parse(`${HEAD}fn main()\n  do print(1)\n`), { milliseconds: 60_000 }));
  assert.deepEqual([all.stopped, all.main], [false, { node: 'main#0', id: 'i1' }]);
});

const told = (before: string, after: string) => changes(look(before), look(after)).filter(c => c.what !== 'value').map(c => [c.what, c.function, c.name ?? '', c.before, c.after, c.edited]);

test('changes: a later line decides the type of earlier ones', () => {
  const body = (last: string) => `fn twice(x)\n  return x + x\n\nfn main()\n  var a = 200\n  let b = a + a\n  let g = \${ $0 + 1 }\n  do print(twice(g(b)))\n${last}`;
  assert.deepEqual(told(body(''), body('  let u8 c = a\n')), [['use', 'twice', '', 'int', 'u8', false], ['name', 'main', 'a', 'int', 'u8', false], ['name', 'main', 'b', 'int', 'u8', false], ['use', 'main', '', 'int', 'u8', false]]);
  const values = changes(look(body('')), look(body('  let u8 c = a\n'))).filter(c => c.what === 'value');
  assert.ok(values.length > 4 && values.every(c => c.before === 'int' && c.after === 'u8'));
  assert.deepEqual(told(body(''), body('  let u8 c = 1\n')), []);
});

test('changes: headers, edited lines, and what is none', () => {
  assert.deepEqual(told('fn f(a, b)\n  return a\n', 'fn f(a, b)\n  do print(b / 2)\n  return a + 1\n'), []);
  assert.deepEqual(told('fn f(a, b)\n  return a\n', 'fn f(a, float b)\n  return a == b\n'), [['result', 'f', '', 'T1', 'bool', false], ['param', 'f', 'b', 'T2', 'float', false]]);
  assert.deepEqual(told('fn f(a, b)\n  return true\n', 'fn f(a, b)\n  return a == b && a < b\n'), [['param', 'f', 'b', 'T2', 'T1', false]]);
  assert.deepEqual(told('fn f<T>(T a, b)\n  return b\n', 'fn f<U>(U a, b)\n  return b\n'), []);
  assert.deepEqual(told('fn main()\n  let a = 1.5\n  do print(a * to<float>(1))\n  let b = to<int>(2)\n', 'fn main()\n  note new\n  let a = 1.5\n  do print(a * to<float>(1))\n  let b = to<u8>(2)\n'), [['name', 'main', 'b', 'int', 'u8', true]]);
  assert.deepEqual(told('fn main()\n  var a = 1\n  do print(a)\n', 'fn main()\n  var a = 1\n  do print(a\n'), []);
  assert.deepEqual(told('fn same(x)\n  return x == 3\n\nfn main()\n  do print(same(5))\n', 'fn same(x)\n  return x == 3\n\nfn main()\n  do print(same(5))\n  do print(same(2.0))\n'), []);
});

test('changes: long functions', () => {
  const long = (n: number, more: string) => `fn main()\n  var a0 = 1\n${more}${Array.from({ length: n }, (_, i) => `  let a${i + 1} = a${i} * 31\n`).join('')}`;
  assert.equal(told(long(3000, ''), long(3000, '  let float x = a0\n')).length, 3001);
  const swap = (a: string, b: string) => long(3000, '').replace('\n', `\n${a}`) + b;
  assert.deepEqual(told(swap('  do print(1)\n', '  do print(2)\n'), swap('  do print(3)\n', '  do print(4)\n')), []);
});

test('a conversion loses something or not: against real values', () => {
  const edges: Record<string, bigint[]> = {};
  const types = ['s8', 's16', 's32', 's64', 'u8', 'u16', 'u32', 'u64'];
  for (const t of types) {
    const b = BigInt(t.slice(1)), [low, high] = t[0] === 'u' ? [0n, (1n << b) - 1n] : [-(1n << b - 1n), (1n << b - 1n) - 1n];
    edges[t] = [low, low + 1n, 0n, 1n, high - 1n, high, high / 2n, high / 3n];
  }
  for (const from of types) for (const to of [...types, 'f32', 'f64']) {
    const kept = edges[from].every(v => {
      const x = convert(v, from, to);
      return typeof x === 'bigint' ? x === v : BigInt(x as number) === v;
    });
    assert.equal(loses(from, to), !kept, `${from} to ${to}`);
  }
  assert.deepEqual([loses('f32', 'f64'), loses('f64', 'f32'), loses('f64', 's64'), loses('f64', 'f64')], [false, true, true, false]);
});

test('random edits: always a report whose parts fit together', () => {
  assert.deepEqual(typing(0, 250).failures, []);
});

test('the command writes long reports into a pipe, and tells changes', () => {
  const cli = (...args: string[]) => spawnSync(process.execPath, [join(SRC, 'cli.ts'), ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const file = join(import.meta.dirname, 'programs/deep.atto'), r = JSON.parse(cli('check', file, '--json').stdout) as Report;
  assert.deepEqual(r, JSON.parse(JSON.stringify(report(check(parse(readFileSync(file, 'utf8')))))));
  assert.deepEqual([cli('changes', file, file).stdout, cli('changes', file, file, '--json').stdout], ['', '[]\n']);
  assert.equal(format(parse(readFileSync(file, 'utf8'))), readFileSync(file, 'utf8'));
});

test('changes: a number that each use decides', () => {
  const half = (extra: string, arg: string) => `fn half(x)\n  var t = 200\n  do print(t + t)\n${extra}  return x\n\nfn main()\n  do half(${arg})\n`, by = '  do print(t == x)\n';
  const t = (a: string, b: string) => told(a, b).filter(c => c[2] === 't').map(c => [c[3], c[4]]);
  assert.deepEqual(t(half('', 'to<u8>(1)'), half(by, 'to<u8>(1)')), [['int', 'u8']]);
  assert.deepEqual(t(half(by, 'to<u8>(1)'), half('', 'to<u8>(1)')), [['u8', 'int']]);
  assert.deepEqual(t(half('', '1'), half(by, '1')), []);
  assert.deepEqual(t(half(by, '1'), half('', '1')), []);
  const alone = (extra: string) => half(extra, '1').replace('do half(1)', 'do print(1)');
  assert.equal(t(alone(''), alone(by)).length, 1);
  assert.deepEqual(t(alone(by), alone('')), []);
});

test('two types: the line where they meet, and what is written there', () => {
  const r = look('fn area(T w, T h)\n  return w * h\n\nfn main()\n  let float w = 1.5\n  let int h = 2\n  do print(area(w, h))\n'.replace('area(T', 'area<T>(T')), [e] = r.errors;
  assert.deepEqual([r.errors.length, e.code, e.causes.map(c => c.line), e.meets?.line], [1, 'two-types', [8, 9], 10]);
  const types = fn(r, 'main').places.filter(p => p.name).map(p => [p.name, p.type]);
  assert.deepEqual(types, [['w', 'float'], ['h', 'int']]);
  const open = look('fn main()\n  let float f = 1.5\n  let int n = 2\n  let c = f\n  let int d = c\n  let e = c + n\n');
  assert.deepEqual(fn(open, 'main').places.filter(p => p.name).map(p => p.type), ['float', 'int', 'float or int?', 'int', '?']);
  assert.equal(open.errors[0].meets?.line, 8);
  assert.equal(look('fn main()\n  let float f = 1.5\n  let int n = 2\n  let e = f + n\n').errors[0].meets, undefined);
  assert.equal(look('fn main()\n  let u8 b = 1\n  let u32 a = b\n').errors[0].meets?.line, 6);
});

test('names of JavaScript, and unknown types in lambdas, are errors and no crash', () => {
  for (const name of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']) for (const body of [`let ${name} x = 1`, `do print(to<${name}>(3))`, `let option<${name}> x = none`]) assert.ok(look(`fn main()\n  ${body}\n`).errors.length, body);
  for (const l of ['${ T t -> t }', '${ x -> to<T>(x) }', '${ T t -> t + t }']) assert.deepEqual(look(`fn main()\n  let f = ${l}\n`).errors.map(e => e.text), ['there is no type T']);
});

test('the time budget holds for wide functions and for many functions', () => {
  const wide = (n: number) => `fn g(${Array.from({ length: n }, (_, i) => `p${i}`).join(', ')})\n${Array.from({ length: n }, (_, i) => `  do print(p${i} * 2 + p${(i * 7 + 3) % n})\n`).join('')}\nfn main()\n  do print(1)\n`;
  for (const body of [wide(2000), Array.from({ length: 8000 }, (_, i) => `fn g${i}()\n  return\n\n`).join('') + 'fn main()\n  do print(1)\n']) {
    const unit = parse(HEAD + body), start = process.cpuUsage(), c = check(unit, { milliseconds: 50 }), used = process.cpuUsage(start);
    assert.ok((used.user + used.system) / 1000 < 1500, `${(used.user + used.system) / 1000} ms, stopped: ${c.stopped}`);
  }
});
