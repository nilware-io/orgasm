/**
 * The language, rule by rule. Expected values are written by hand from docs/language.md, section 11.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { look, output, errors, typeOf, needs } from './helpers.ts';

const same = 'fn same(x)\n  return x == 3\n\n';

test('the example: one function, used with an int, a float and an optional int', () => {
  const text = same + `fn main()
  let int count = 3
  let option<int> maybe = some(3)
  let option<int> nothing = none
  do print(same(5))
  do print(same(count))
  do print(same(3.0))
  do print(same(maybe))
  do print(same(nothing))
`;
  assert.deepEqual(output(text), ['false', 'true', 'true', 'true', 'false']);
  assert.deepEqual(needs(text, 'same'), ['T1 == 3']);
  const f = look(text).functions.find(f => f.name === 'same')!;
  assert.deepEqual(f.instances.map(i => i.args).sort(), [['float'], ['int'], ['option<int>']]);
  assert.equal(f.result, 'bool');
});

test('the example as a lambda', () => {
  assert.deepEqual(output(`fn main()
  let same = \${ $0 == 3 }
  do print(same(3))
  do print(same(2.5))
  do print(same(some(3)))
`), ['true', 'false', 'true']);
});

test('the number beside an optional takes the type inside it', () => {
  assert.deepEqual(errors(same + 'fn main()\n  let option<bool> b = some(true)\n  do print(same(b))\n'), ['no-fit | 3']);
  assert.deepEqual(errors('fn main()\n  let option<u8> b = some(300)\n'), ['no-fit | 300)']);
  assert.deepEqual(errors('fn main()\n  let option<int> b = 3\n'), ['no-fit | 3']);
  assert.deepEqual(errors('fn main()\n  let option<int> b = some(3)\n  do print(b < 4)\n'), ['not-possible | b < 4)']);
});

test('lambdas are generic, also when they are passed on', () => {
  const text = `fn both(f, x, y)
  do print(f(x))
  return f(y)

fn main()
  let float k = 0.5
  let twice = \${ $0 + $0 }
  let scale = \${ $0 * k }
  do print(both(twice, 4, 1.25))
  do print(scale(3))
`;
  assert.deepEqual(output(text), ['8', '2.5', '1.5']);
  assert.deepEqual(needs(text, 'both'), ['print(T1(T2))', 'T1(T3) gives T4']);
});

test('average: T is decided by a number, the count is converted', () => {
  const text = `fn average<T>(T sum, n)
  return sum / to<T>(n)

fn main()
  let u64 count = 4
  do print(average(10.0, count))
  do print(average(10, count))
`;
  assert.deepEqual(output(text), ['2.5', '2.5']);
  assert.deepEqual(needs(text, 'average'), ['T / T', 'to<T>(T1)']);
});

test('total wraps in the type of the use', () => {
  assert.deepEqual(output(`fn total(n)
  var sum = 0
  for i in 0 .. n
    sum += i * i
  return sum

fn main()
  let u8 a = 20
  do print(total(20))
  do print(total(a))
`), ['2470', '166']);
});

test('a function that calls itself', () => {
  assert.deepEqual(output(`fn fact(n)
  if n <= 1
    return 1
  return n * fact(n - 1)

fn main()
  let u64 b = 20
  do print(fact(5))
  do print(fact(b))
`), ['120', '2432902008176640000']);
});

test('two functions that call each other keep one set of types', () => {
  const text = `fn even(n)
  if n == 0
    return true
  return odd(n - 1)

fn odd(n)
  if n == 0
    return false
  return even(n - 1)

fn main()
  let u8 a = 7
  do print(even(a))
  do print(odd(9))
`;
  assert.deepEqual(output(text), ['false', 'true']);
});

test('inside itself a function has one set of types, also through a lambda and as a value', () => {
  const text = `fn apply(f, x)
  return f(x)

fn count(n, step)
  if n <= step
    return step
  return apply(\${ count($0, 1) }, n - step)

fn main()
  let u8 a = 9
  do print(count(a, 2))
`;
  assert.deepEqual(output(text), ['1']);
  assert.deepEqual(typeOf(text, 'count', 'step'), ['u8']);
});

test('a result can decide a type', () => {
  const text = `fn T zero<T>()
  return 0

fn main()
  let float a = zero()
  let b = a + 1
  let c = zero()
`;
  assert.deepEqual(typeOf(text, 'main', 'b'), ['float']);
  assert.deepEqual(typeOf(text, 'main', 'c'), ['int']);
  assert.equal(look(text).functions.find(f => f.name === 'zero')!.instances.length, 2);
});

test('a function is a value', () => {
  const text = same + `fn use(f, x)
  return f(x)

fn show(f, x)
  do f(x)

fn main()
  let a = use(same, 2.5)
  do print(a)
  do show(print, 7)
`;
  assert.deepEqual(output(text), ['false', '7']);
  assert.deepEqual(typeOf(text, 'main', 'a'), ['bool']);
});

test('a named number has a type for each reader', () => {
  const text = `fn void byte(u8 x)
  do print(x)

fn void real(float x)
  do print(x)

fn main()
  let n = 5
  do byte(n)
  do real(n)
`;
  assert.deepEqual(output(text), ['5', '5']);
});

test('types travel backwards inside a function', () => {
  const text = `fn void byte(u8 x)
  do print(x)

fn main()
  var m = 1
  let h = m * 200
  do byte(m)
  do print(h * 2)
`;
  assert.deepEqual(typeOf(text, 'main', 'h'), ['u8']);
  assert.deepEqual(output(text), ['1', '144']);
});

test('numbers are exact until they meet a type', () => {
  assert.deepEqual(output('fn main()\n  let float half = 1/2\n  do print(half)\n'), ['0.5']);
  assert.deepEqual(output('fn main()\n  do print(1/3 + 2/3)\n  do print(-7 % 3)\n  do print(0xff)\n'), ['1', '-1', '255']);
  assert.deepEqual(errors('fn main()\n  let u8 d = 300\n'), ['no-fit | 300']);
  assert.deepEqual(errors('fn main()\n  let int e = 1/2\n'), ['no-fit | 1/2']);
  assert.deepEqual(errors('fn main()\n  let int e = 2.0\n'), ['no-fit | 2.0']);
  assert.deepEqual(errors('fn main()\n  var f = 3000000000\n'), ['no-fit | 3000000000']);
  assert.deepEqual(errors('fn main()\n  let float f = 16777217\n'), ['no-fit | 16777217']);
  assert.deepEqual(errors('fn main()\n  let u32 f = -1\n'), ['no-fit | -1']);
  assert.deepEqual(errors('fn main()\n  let n = 1/0\n'), ['not-possible | 1/0']);
  assert.deepEqual(errors('fn main()\n  let n = 1e9999999\n'), ['limit | 1e9999999']);
  assert.deepEqual(output('fn main()\n  let float f = 3.4028235e38\n  do print(f)\n'), ['3.4028235e+38']);
});

test('no silent conversion', () => {
  const vars = 'fn main()\n  let int n = 4\n  let float f = 1.5\n  let u8 b = 1\n  let u32 w = 1\n';
  assert.deepEqual(errors(vars + '  let a = n * f\n'), ['two-types | n * f']);
  assert.deepEqual(errors(vars + '  let a = n + 0.5\n'), ['no-fit | 0.5']);
  assert.deepEqual(errors(vars + '  let a = w + b\n'), ['two-types | w + b']);
  assert.deepEqual(errors(vars + '  let u32 a = b\n'), ['two-types | let u8 b = 1']);
  assert.deepEqual(errors(vars + '  if n\n    do print(1)\n'), ['two-types | let int n = 4']);
  assert.deepEqual(errors(vars + '  do print(n == f)\n'), ['two-types | n == f)']);
  assert.deepEqual(errors(vars + '  do print(true + 1)\n'), ['not-possible | true + 1)']);
  assert.deepEqual(errors(vars + '  let a = f % f\n'), ['not-possible | f % f']);
  assert.deepEqual(errors(vars + '  for i in 0 .. f\n    do print(i)\n'), ['not-possible | for i in 0 .. f']);
  assert.deepEqual(errors(vars + '  let a = to<float>(true)\n'), ['not-possible | to<float>(true)']);
  assert.deepEqual(errors(vars + '  let a = to<float>(n) * f + to<float>(b)\n'), []);
});

test('two types for one value name every place that brought one', () => {
  const r = look(`fn void byte(u8 x)
  do print(x)

fn main()
  var m = 5
  let float g = m
  do byte(m)
`);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].code, 'two-types');
  assert.deepEqual(r.errors[0].causes.map(c => c.line), [9, 10]);
});

test('an error in a use says where it is and how one gets there', () => {
  const r = look(`fn tune(x)
  return x * 0.5

fn use(n)
  return tune(n)

fn main()
  let int n = 4
  let a = use(n)
  let b = use(true)
`);
  assert.deepEqual(r.errors.map(e => [e.code, e.line, e.trail.map(t => t.line)]), [
    ['not-possible', 5, [13, 8]],
    ['no-fit', 5, [12, 8]],
  ]);
  assert.match(r.errors[1].text, /0\.5 does not fit in int/);
});

test('a lambda that never returns, and whose own result decides its types', () => {
  const f = (last: string) => `fn main()
  let g = \${ $1 <= 0 ? $0($0, $1 - 1, 1, 1) : $0($0, $1 - 1, to<u8>($2), $0($0, $1 - 1, $3, $3)) }
  ${last}
`;
  assert.deepEqual(errors(f('do print(g(g, 0, 3, 3))')).map(e => e.split(' ')[0]).filter((e, i, all) => all.indexOf(e) === i), ['undecided']);
  assert.deepEqual(errors(f('let float x = g(g, 0, 2.5, 300)')).map(e => e.split(' ')[0]).filter((e, i, all) => all.indexOf(e) === i), ['undecided']);
});

test('a number that waits for a call which waits for the number', () => {
  assert.deepEqual(output(`fn main()
  let g = \${ $1 <= 0 ? $2 : ($0($0, $1 - 1, $3 + 1, 1/2 + $2) == $3 ? $2 : $2) }
  do print(g(g, 0, 2, 1/2))
`), ['2']);
});

test('nothing decides a type', () => {
  assert.deepEqual(errors('fn main()\n  let w = ${ $0($0) }\n  let r = w(w)\n'), ['undecided | let r = w(w)']);
  assert.deepEqual(errors('fn main()\n  let x = none\n'), ['undecided | let x = none']);
  assert.deepEqual(errors('fn main()\n  do print(none == none)\n'), ['undecided | none == none)']);
  assert.deepEqual(errors('fn loop(n)\n  return loop(n)\n\nfn main()\n  do print(1)\n'), ['undecided | loop(n)']);
  assert.deepEqual(errors('fn int f<T>()\n  return 1\n\nfn main()\n  do print(f())\n'), ['undecided | f())']);
});

test('types that never end', () => {
  assert.deepEqual(errors(`fn int deep<T>(T x)
  return deep(\${ x })

fn main()
  let a = deep(1)
`), ['endless | deep(1)']);
  assert.deepEqual(errors('fn deep(x, n)\n  if n == 0\n    return 0\n  return deep(${ x }, n - 1)\n\nfn main()\n  do print(1)\n').map(e => e.split(' ')[0]), ['endless']);
});

test('a whole header lets a function call itself with other types', () => {
  assert.deepEqual(output(`fn int depth<T>(T x, int n)
  do print(x)
  if n == 0
    return 0
  return 1 + depth(to<float>(x) / 2, n - 1)

fn main()
  do print(depth(5, 2))
`), ['5', '2.5', '1.25', '2']);
  assert.deepEqual(errors(`fn T power<T>(T x, int n)
  if n == 0
    return 1
  return x * power(x, n - 1)

fn main()
  do print(power(2.5, 2))
  do print(power(true, 2))
`).map(e => e.split(' ')[0]), ['not-possible']);
});

test('names', () => {
  assert.deepEqual(errors('fn main()\n  do print(x)\n'), ['name | x)']);
  assert.deepEqual(errors('fn main()\n  let x = 1\n  let x = 2\n'), ['name | let x = 2']);
  assert.deepEqual(errors('fn a()\n  return 1\n\nfn main()\n  let a = 2\n'), ['name | let a = 2']);
  assert.deepEqual(errors('fn main()\n  let x = 1\n  x = 2\n'), ['not-possible | x = 2']);
  assert.deepEqual(errors('fn main()\n  if true\n    let int x = 1\n  do print(x)\n'), ['name | x)']);
  assert.deepEqual(errors('fn main()\n  let T x = 1\n'), ['name | T x = 1']);
  assert.deepEqual(errors('fn main()\n  var int x = 1\n  let f = ${ $0 + x }\n  do print(f(1))\n'), ['not-possible | x }']);
  assert.deepEqual(errors('fn main()\n  do print($0)\n'), ['name | $0)']);
  assert.deepEqual(errors('fn a(int x)\n  do print(x)\n\nfn a(int x)\n  do print(x)\n\nfn main()\n  do a(1)\n'), ['name | a(int x)', 'name | a(int x)'].map(x => x.replace('a(', 'fn a(')));
  assert.deepEqual(errors('fn main()\n  break\n'), ['not-possible | break']);
});

test('results', () => {
  assert.deepEqual(errors('fn f(int x)\n  if x == 1\n    return 2\n\nfn main()\n  do f(1)\n').map(e => e.split(' ')[0]), ['no-return']);
  assert.deepEqual(errors('fn int f()\n  do print(1)\n\nfn main()\n  do f()\n').map(e => e.split(' ')[0]), ['no-return']);
  assert.deepEqual(errors('fn int f()\n  while true\n    return 1\n\nfn main()\n  do f()\n'), []);
  assert.deepEqual(errors('fn main()\n  let a = print(1)\n'), ['not-possible | print(1)']);
  assert.deepEqual(errors('fn f(g)\n  return g(1)\n\nfn main()\n  do f(print)\n').map(e => e.split(' ')[0]), ['not-possible']);
  assert.deepEqual(errors('fn f(x)\n  return x\n\nfn main()\n  do f(1, 2)\n'), ['not-possible | f(1, 2)']);
  assert.deepEqual(errors('fn main()\n  let int n = 1\n  do n(2)\n'), ['not-possible | n(2)']);
});

test('one bad function leaves the others alone', () => {
  const text = `fn bad(x)
  return x + true

fn good(x)
  return x + 1

fn main()
  let a = bad(1)
  let b = good(2.5)
`;
  assert.deepEqual(errors(text), ['not-possible | x + true']);
  assert.equal(look(text).functions.find(f => f.name === 'good')!.instances[0].result, 'float');
});

test('a lambda that nobody calls is still read', () => {
  assert.deepEqual(errors('fn main()\n  let f = ${ $0 + (true + 1) }\n'), ['not-possible | true + 1) }']);
});

test('what it computes', () => {
  assert.deepEqual(output(`fn main()
  let s8 low = -128
  let s8 one = -1
  let int seven = -7
  let float big = 1e20
  let float nan = to<float>(0) / to<float>(0)
  do print(low div one)
  do print(low % one)
  do print(-low)
  do print(seven div 2)
  do print(seven % 2)
  do print(to<u8>(seven))
  do print(to<int>(big))
  do print(to<u8>(-big))
  do print(to<int>(nan))
  do print(nan == nan)
  do print(nan)
  do print(-(to<float>(0)))
  do print(to<int>(2.75 * to<float>(1)))
  do print(1 / to<f64>(3))
  do print(1 / to<f32>(3))
  do print(seven div 0)
`), ['-128', '0', '-128', '-3', '-1', '249', '2147483647', '0', '0', 'false', 'nan', '-0', '2',
    '0.3333333333333333', '0.33333334', 'stopped: division by zero at demo:25']);
});

test('order: left to right, and only what is needed', () => {
  assert.deepEqual(output(`fn say(x)
  do print(x)
  return x

fn pick(a, b, c)
  return b

fn main()
  do print(say(1) + say(2) * say(3))
  do pick(say(4), say(5), say(6))
  do print(say(false) && say(true))
  do print(say(true) || say(false))
  let a = say(true) ? say(7) : say(8)
`), ['1', '2', '3', '7', '4', '5', '6', 'false', 'false', 'true', 'true', 'true', '7']);
});

test('loops', () => {
  assert.deepEqual(output(`fn main()
  var int n = 0
  while true
    n += 1
    if n == 2
      continue
    elif n > 4
      break
    else
      do print(n)
  for i in to<u8>(253) .. 255
    do print(i)
  for i in 3 .. 1
    do print(i)
`), ['1', '3', '4', '253', '254']);
});

test('a type name stays any type inside its function', () => {
  const main = '\nfn main()\n  do print(1)\n';
  assert.deepEqual(errors('fn T lerp<T>(T a, T b, float t)\n  return a + (b - a) * t\n' + main), ['two-types | (b - a) * t']);
  assert.deepEqual(errors('fn T pick<T>(T a)\n  let int z = a\n  return a\n' + main), ['two-types | let int z = a']);
  assert.deepEqual(errors('fn two<T, U>(T a, U b)\n  return a + b\n' + main), ['two-types | a + b']);
  assert.deepEqual(errors('fn ret<T, U>(T a, U b, bool c)\n  if c\n    return a\n  return b\n' + main), ['two-types | fn ret<T, U>(T a, U b, bool c)']);
  assert.deepEqual(errors('fn lam<T>(T x, float k)\n  let f = ${ $0 * k }\n  return f(x)\n' + main).map(e => e.split(' ')[0]), ['two-types']);
  assert.deepEqual(output(`fn T lerp<T>(T a, T b, float t)
  return a + (b - a) * to<T>(t)

fn main()
  let f64 end = 0.1
  do print(lerp(0, end, 1))
  let float k = 2
  let scale = \${ lerp(0, $0, k) }
  do print(scale(to<u8>(4)))
  do print(scale(end))
`), ['0.1', '8', '0.2']);
});

test('a lambda can name its values', () => {
  const text = `fn ap(f, x)
  return f(x)

fn main()
  let add = \${ x -> \${ y -> x + y } }
  do print(add(1)(2))
  do print(add(1.5)(2))
  do print(ap(\${ _x -> 7 }, true))
  let u8 b = 250
  let far = \${ x, int n -> to<int>(x) + n }
  do print(far(b, 300))
  do print(add(b)(10))
`;
  assert.deepEqual(output(text), ['3', '3.5', '7', '550', '4']);
  assert.deepEqual(errors('fn main()\n  let f = ${ x -> x + $0 }\n'), ['name | $0 }']);
  assert.deepEqual(errors('fn main()\n  let x = 1\n  let f = ${ x -> x }\n'), ['name | x -> x }']);
  assert.deepEqual(errors('fn main()\n  let f = ${ int x -> x }\n  do print(f(1.5))\n'), ['no-fit | 1.5))']);
  assert.deepEqual(errors('fn main()\n  let f = ${ x -> 1 }\n  do print(f())\n'), ['not-possible | f())']);
});

test('a lambda that calls itself: the types of its values are decided before the call', () => {
  const g = (n: string, k: string) => `fn main()\n  let ${k}\n  let g = \${ $1 <= 0 ? to<int>($2 + $2) : $0($0, $1 - 1, ${n}) }\n  do print(g(g, 1, k))\n`;
  assert.deepEqual(output(g('200', 'u8 k = 3')), ['400']);
  assert.deepEqual(output(g('300', 'u8 k = 3')), ['600']);
  assert.deepEqual(errors(g('3000000000', 's64 k = 3')), ['no-fit | 3000000000) }']);
  assert.deepEqual(output(g('to<u8>(200)', 'u8 k = 3')), ['144']);
  assert.deepEqual(output('fn u32 up(f, u8 x, n)\n  return n <= 0 ? to<u32>(x) : f(f, 200, n - 1)\n\nfn main()\n  do print(up(up, 3, 2))\n'), ['200']);
});

test('a function that gives itself to itself has no finite type', () => {
  const f = (own: string) => `fn f(g, n)\n  if n <= 0\n    return 0\n  return ${own}, n - 1)\n\nfn main()\n  do print(f(f, 3))\n`;
  assert.deepEqual(errors(f('f(f')).map(e => e.split(' ')[0]), ['endless']);
  assert.deepEqual(output(f('g(g')), ['0']);
});

test('needs name every call, and what calls give together', () => {
  assert.deepEqual(needs('fn pick(c, f, g, x)\n  return c ? f(x) : g(x)\n\nfn main()\n  do print(1)\n', 'pick'), ['T1(T3) gives T4', 'T2(T3) gives T4']);
  assert.deepEqual(needs('fn sum(f, x)\n  return f(x) + f(2)\n\nfn main()\n  do print(1)\n', 'sum'), ['T3 + T3', 'T1(T2) gives T3', 'T1(2) gives T3']);
  assert.deepEqual(needs('fn when(f, x)\n  if f(x)\n    do f(x)\n\nfn main()\n  do print(1)\n', 'when'), ['T1(T2) gives bool', 'T1(T2)']);
});

test('long functions, long sums and deep use of lambdas stay far from the limits', () => {
  const lines = Array.from({ length: 3000 }, (_, i) => `  let a${i + 1} = a${i} * 31 + ${i}\n`).join('');
  assert.deepEqual(errors(`fn main()\n  let int a0 = 1\n${lines}  do print(a3000)\n`), []);
  assert.deepEqual(output(`fn main()\n  let int a = 1\n  do print(a${' + a'.repeat(248)})\n`), ['249']);
  const again = Array.from({ length: 30 }, (_, i) => `  let g${i + 1} = \${ g${i}(g${i}($0)) }\n`).join('');
  assert.deepEqual(errors(`fn main()\n  let int k = 1\n  let g0 = \${ $0 + 1 }\n${again}  let x = g30(k)\n`), []);
  assert.deepEqual(errors(`fn main()\n  let int a = 1\n  do print(a${' + a'.repeat(249)})\n`).map(e => e.split(' ')[0]), ['limit']);
  const deep = Array.from({ length: 40 }).reduce<string>(e => `(${e}${' + a'.repeat(200)})`, 'a');
  assert.deepEqual(errors(`fn main()\n  let int a = 1\n  do print(${deep})\n`).map(e => e.split(' ')[0]), ['limit']);
  assert.deepEqual(errors(`fn main()\n  do print(${'('.repeat(60)}1${')'.repeat(60)})\n`).map(e => e.split(' ')[0]), ['limit']);
});

test('calls that nest too deep for the interpreter are no crash', () => {
  assert.throws(() => output('fn f(n)\n  return f(n + 1) + 1\n\nfn main()\n  let int a = f(1)\n'), { message: 'depth' });
});

test('the report has what a view draws: lines, wires, and the instance behind each call', () => {
  const r = look(`fn both(f, x)
  if x == x
    return f(x)
  else
    return f(x)

fn main()
  let int a = 1
  do print(both(\${ $0 + 1 }, a))
  do print(both(\${ $0 + 2 }, a))
`), both = r.functions[0], main = r.functions[1];
  assert.deepEqual(both.lines.map(l => [l.kind, l.parent, l.arm]), [['if', undefined, undefined], ['return', both.lines[0].node, 0], ['return', both.lines[0].node, 1]]);
  assert.equal(both.instances.length, 2);
  assert.notEqual(both.instances[0].args[0], both.instances[1].args[0]);
  const to = main.instances[0].calls.flatMap(c => c.to === 'print' ? [] : [c.to]);
  assert.deepEqual(to.map(t => t.id).sort(), ['i1', 'i2']);
  assert.equal(to.every(t => t.node === both.node), true);
  assert.equal(main.wires.filter(w => w.from === main.lines[0].node).length, 2);
});
