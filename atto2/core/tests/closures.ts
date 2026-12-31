/**
 * Random programs in which functions are values.
 *
 * `passed` makes programs that are correct by construction, like `typed`, but with function types: lambdas
 * that take and return lambdas, copy them, and go through `apply`, `twice` and `comp`, also inside each other. The shapes
 * come from checks from outside, whose generators found calls that were refused for being inside themselves. `fix` brings recursion;
 * in its steps every number has a written type, because a lone one would become an `int` or a `float`.
 *
 * `nested` makes few lines with many or endless types: lambdas that call the ones before them, lambdas
 * that give themselves a new lambda, and ones that lead to each other in rings. Some are refused. The checker has to
 * say so soon, and say the same in every order.
 *
 * `ring` makes up to three lambdas or functions that all get each other, with lone numbers in them, and uses of
 * them. It gives the parts, so that a test can put them in another order, name them anew, or take one use alone.
 */
import { Random } from '../src/solve.ts';
import { HEAD } from './helpers.ts';
import { NUMBERS, WHOLES, type Typed } from './random.ts';

interface FnType { args: Ty[]; result: Ty }
type Ty = string | FnType;
interface Name { name: string; type: Ty; set: boolean }

const isFn = (t: Ty): t is FnType => typeof t !== 'string';
const same = (a: Ty, b: Ty) => JSON.stringify(a) === JSON.stringify(b);
const TOOLS = ['fn say(x)\n  do print(x)\n  return x', 'fn id<T>(T x)\n  return x', 'fn apply(f, x)\n  return f(x)', 'fn twice(f, x)\n  return f(f(x))',
  'fn comp(f, g)\n  return ${ x -> f(g(x)) }',
  'fn fix(f)\n  let go = ${ self, int n, x -> f(${ m, y -> self(self, m, y) }, n, x) }\n  return ${ n, x -> go(go, n, x) }'];

class Passer {
  r: Random; n = 0; budget = 0; strict = false; fns: { name: string; type: FnType }[] = []; types = new Map<string, string>();
  constructor(seed: number) { this.r = new Random(seed); }
  pick<T>(a: T[]): T { return a[this.r.int(a.length)]; }
  chance(p: number): boolean { return this.r.next() < p; }
  fresh(): string { return `v${this.n++}`; }
  some<T>(most: number, make: () => T): T[] { return Array.from({ length: 1 + this.r.int(most) }, make); }
  plain(): string {
    if (this.chance(0.75)) return this.pick(NUMBERS);
    return this.chance(0.5) ? 'bool' : `option<${this.chance(0.8) ? this.pick(NUMBERS) : 'bool'}>`;
  }
  fn(d: number): FnType {
    return { args: this.some(3, () => d > 0 && this.chance(0.25) ? this.fn(d - 1) : this.plain()), result: d > 0 && this.chance(0.35) ? this.fn(d - 1) : this.plain() };
  }
  literal(t: string): string { return this.strict && t !== 'bool' ? `to<${t}>(${this.number(t)})` : this.number(t); }
  number(t: string): string {
    return t === 'bool' ? this.pick(['true', 'false']) : this.pick(t[0] === 'f' ? ['0.5', '2.0', '1.25', '0.1', '3', '1e10', '0'] : ['0', '1', '2', '3', '7', '100', '127']);
  }
  leaf(t: string): string {
    if (t.startsWith('option')) return `some(${this.leaf(t.slice(7, -1))})`;
    return t === 'bool' ? this.literal(t) : `to<${t}>(${this.number(t)})`;
  }
  /** `inside`: in a lambda, which cannot use a `var`. */
  expr(t: Ty, names: Name[], d: number, inside = false): string {
    this.budget--;
    const low = d <= 0 || this.budget < 0, sub = (t: Ty) => this.expr(t, names, d - 1, inside), sees = names.filter(v => !(inside && v.set));
    const direct = sees.filter(v => same(v.type, t));
    if (direct.length && this.chance(low ? 0.85 : 0.22)) return this.pick(direct).name;
    if (isFn(t)) return this.lambda(t, names, d - 1);
    if (low) return this.leaf(t);
    const o = this.r.int(100), a = this.plain(), b = this.plain();
    const local = sees.filter((v): v is Name & { type: FnType } => isFn(v.type) && same(v.type.result, t)), known = this.fns.filter(f => same(f.type.result, t));
    const f = o < 30 && local.length ? this.pick(local) : o < 42 && known.length ? this.pick(known) : null;
    if (f) return `${f.name}(${f.type.args.map(sub).join(', ')})`;
    if (o < 50) return `${t.startsWith('option') || this.chance(0.5) ? 'id' : 'say'}(${sub(t)})`;
    if (o < 56) return `(${sub('bool')} ? ${sub(t)} : ${sub(t)})`;
    if (o < 62) {
      const args = this.some(3, () => this.plain());
      return `${this.lambda({ args, result: t }, names, d - 1)}(${args.map(sub).join(', ')})`;
    }
    if (o < 67) return `apply(${sub({ args: [a], result: t })}, ${sub(a)})`;
    if (o < 70) return `twice(${sub({ args: [t], result: t })}, ${sub(t)})`;
    if (o < 73) return `comp(${sub({ args: [b], result: t })}, ${sub({ args: [a], result: b })})(${sub(a)})`;
    if (o < 75) return this.recursion(t, a, names, d - 1);
    if (o < 77) return `(${sub({ args: [a], result: { args: [b], result: t } })})(${sub(a)})(${sub(b)})`;
    if (t === 'bool') {
      if (this.chance(0.2)) return `!(${sub(t)})`;
      if (this.chance(0.25)) return `(${sub(t)} ${this.pick(['&&', '||'])} ${sub(t)})`;
      if (NUMBERS.includes(a)) return this.binary(this.pick(['<', '<=', '>', '>=', '==', '!=']), a, sub);
      const other = !a.startsWith('option') ? sub(a) : this.chance(0.3) ? 'none' : sub(this.chance(0.5) ? a.slice(7, -1) : a);
      return `(${sub(a)} ${this.pick(['==', '!='])} ${other})`;
    }
    if (t.startsWith('option')) return `some(${sub(t.slice(7, -1))})`;
    if (this.chance(0.2)) return `to<${t}>(${sub(this.pick(NUMBERS))})`;
    if (this.chance(0.12)) return `-(${sub(t)})`;
    return this.binary(this.pick(t[0] === 'f' ? ['+', '-', '*', '/'] : ['+', '-', '*', 'div', '%']), t, sub);
  }
  binary(op: string, t: string, sub: (t: Ty) => string): string {
    const a = sub(t);
    if (!this.chance(0.35)) return `(${a} ${op} ${sub(t)})`;
    return this.chance(0.25) ? `(${this.literal(t)} ${op} ${a})` : `(${a} ${op} ${this.literal(t)})`;
  }
  /** `fix` of a step that goes down to 0 and then ends. */
  recursion(t: string, x: string, names: Name[], d: number): string {
    const strict = this.strict, [again, n, v, b] = Array.from({ length: 4 }, () => this.fresh());
    const all = [...names.filter(v => !v.set), { name: n, type: 's32', set: false }, { name: v, type: x, set: false }], make = (t: string, more: Name[] = []) => this.expr(t, [...all, ...more], d - 1, true);
    this.strict = true;
    const step = `\${ ${again}, int ${n}, ${v} -> ${n} <= 0 ? ${make(t)} : apply(\${ ${b} -> ${make(t, [{ name: b, type: t, set: false }])} }, ${again}(${n} - 1, ${make(x)})) }`;
    this.strict = strict;
    return `fix(${step})(${this.r.int(4)}, ${this.expr(x, names, d - 1, true)})`;
  }
  lambda(t: FnType, names: Name[], d: number): string {
    const own = t.args.map(type => ({ name: this.fresh(), type, set: false }));
    let body = this.expr(t.result, [...names.filter(v => !v.set), ...own], Math.min(d, 4), true);
    if (!isFn(t.result) && !body.includes('${') && new RegExp(`\\b${own.at(-1)!.name}\\b`).test(body) && this.chance(0.4)) {
      own.forEach((v, i) => { body = body.replace(new RegExp(`\\b${v.name}\\b`, 'g'), () => `$${i}`); });
      return `\${ ${body} }`;
    }
    return `\${ ${own.map(v => `${!isFn(v.type) && this.chance(0.25) ? v.type + ' ' : ''}${v.name}`).join(', ')} -> ${body} }`;
  }
  lines(names: Name[], d: number, indent: string, count: number): string[] {
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
      this.budget = 40;
      const o = this.r.int(100), vars = names.filter(v => v.set);
      if (o < 50) {
        const type: Ty = this.chance(0.25) ? this.fn(1) : this.plain(), set = !isFn(type) && this.chance(0.35), name = this.fresh();
        out.push(`${indent}${set ? 'var' : 'let'} ${!isFn(type) && this.chance(0.35) ? type + ' ' : ''}${name} = ${this.expr(type, names, 4)}`);
        names.push({ name, type, set });
        if (!isFn(type)) this.types.set(name, type);
      } else if (o < 65 && vars.length) {
        const v = this.pick(vars), t = v.type as string;
        const op = NUMBERS.includes(t) && this.chance(0.6) ? this.pick(t[0] === 'f' ? ['+=', '-=', '*=', '/='] : ['+=', '-=', '*=', 'div=', '%=']) : '=';
        out.push(`${indent}${v.name} ${op} ${this.expr(t, names, 3)}`);
      } else if (o < 90 && d > 0) {
        out.push(`${indent}if ${this.expr('bool', names, 3)}`, `${indent}  do print(1)`, ...this.lines([...names], d - 1, indent + '  ', 1 + this.r.int(2)));
        if (this.chance(0.5)) out.push(`${indent}else`, `${indent}  do print(2)`);
      } else if (d > 0) {
        const t = this.pick(WHOLES), name = this.fresh();
        out.push(`${indent}for ${name} in to<${t}>(0) .. to<${t}>(${1 + this.r.int(3)})`, `${indent}  do print(${name})`,
          ...this.lines([...names, { name, type: t, set: false }], d - 1, indent + '  ', 1 + this.r.int(2)));
      } else out.push(`${indent}do print(${this.expr(this.chance(0.8) ? this.pick(NUMBERS) : 'bool', names, 4)})`);
    }
    return out;
  }
  program(): Typed {
    const fns = [...TOOLS];
    for (let i = this.r.int(5); i > 0; i--) {
      const type: FnType = { args: this.some(3, () => this.chance(0.2) ? this.fn(0) : this.plain()), result: this.chance(0.2) ? this.fn(1) : this.plain() };
      const name = `f${i}`, own = type.args.map(type => ({ name: this.fresh(), type, set: false }));
      const head = `fn ${!isFn(type.result) && this.chance(0.3) ? type.result + ' ' : ''}${name}(${own.map(v => `${!isFn(v.type) && this.chance(0.4) ? v.type + ' ' : ''}${v.name}`).join(', ')})`;
      const lines = this.lines(own, 2, '  ', 1 + this.r.int(4));
      this.budget = 40;
      fns.push([head, ...lines, `  return ${this.expr(type.result, own, 3)}`].join('\n'));
      this.fns.push({ name, type });
    }
    this.types = new Map();
    fns.push(['fn main()', ...this.lines([], 2, '  ', 4 + this.r.int(8)), '  do print(0)'].join('\n'));
    return { text: `${HEAD}${this.r.shuffle(fns).join('\n\n')}\n`, types: this.types };
  }
}

export const passed = (seed: number): Typed => new Passer(seed).program();

export function nested(seed: number): string {
  const r = new Random(seed), pick = <T,>(a: T[]) => a[r.int(a.length)], type = () => pick(['int ', '', '', 'u8 ']);
  const use = () => pick(['s', 's', '1', '2.5', 'k']), out = ['fn main()', '  let int s = 1', `  let ${pick(['u8', 'float', 'int'])} k = 2`];
  const shape = r.int(4), print = (call: string) => out.push(pick([`  do print(${call})`, `  let ${pick(['float', 'int', 'u8'])} z${out.length} = ${call}`]));
  if (shape === 0) {
    const n = 3 + r.int(50), t = type(), before = (i: number) => `a${Math.max(0, i - 1 - r.int(3))}`;
    out.push(`  let a0 = \${ ${t}x -> ${pick(['x', '1', 'x + 1', 'x / 2', 'x div 2', '2.5'])} }`);
    for (let i = 1; i < n; i++) out.push(`  let a${i} = \${ ${pick([t, ''])}x -> ${pick([`x > 0 ? ${before(i)}(x) : ${before(i)}(x)`, `${before(i)}(x) + ${before(i)}(x)`, `${before(i)}(x)`, `${before(i)}(${before(i)}(x))`])} }`);
    for (let i = 1 + r.int(3); i > 0; i--) print(`a${pick([n - 1, r.int(n)])}(${use()})`);
  } else if (shape === 1) {
    const next = () => `f(f, ${pick(['g', '${ g($0) }', '${ g($0) + 1 }', '${ $0 }', `\${ ${type()}z -> g(z) }`, '${ z -> z + n }'])}, ${pick(['n', 'n - 1', '1', 'g(n)'])})`;
    out.push(`  let w = \${ f, g, ${type()}n -> ${pick(['n <= 0 ? g(n) : ', 'n <= 0 ? 1 : ', ''])}${pick([next(), `${next()} + ${next()}`, `(${next()} == ${next()} ? n : n)`])} }`);
    print(`w(w, \${ $0 }, ${use()})`);
  } else if (shape === 2) {
    const pins = 1 + r.int(4), names = Array.from({ length: pins }, (_, i) => `p${i}`), to = () => pick([...names, ...names, '1', `to<${pick(NUMBERS)}>(${names[0]})`]);
    const call = (f: string) => `${f}(f, g, n - 1, ${names.map(to).join(', ')})`, lambda = () => `\${ f, g, n, ${names.join(', ')} -> n <= 0 ? ${pick(['1', '2.5', 'p0', 'n'])} : ${pick([call('f'), `${call('g')} + ${call('f')}`, call('g'), `(${call('g')} == ${call('f')} ? 1 : 2)`])} }`;
    out.push(`  let v = ${lambda()}`, `  let w = ${lambda()}`);
    print(`v(v, w, ${use()}, ${names.map(use).join(', ')})`);
    print(`w(v, w, ${use()}, ${names.map(use).join(', ')})`);
  } else {
    const n = 2 + r.int(40), fns = [`fn wrap(g)\n  return \${ ${type()}x -> g(x)${pick(['', ' + 1'])} }`, 'fn apply(f, x)\n  return f(x)', `fn m0()\n  return \${ ${pick(['$0', '$0 + 1', '1'])} }`];
    for (let i = 1; i < n; i++) fns.push(`fn m${i}()\n  return ${pick([`wrap(m${i - 1}())`, `\${ x -> apply(m${i - 1}(), x) }`, `\${ x -> apply(\${ y -> m${i - 1}()(y) }, ${pick(['x', '2'])}) }`])}`);
    fns.push(`fn use(f, a)\n  return apply(\${ x -> apply(${pick(['f', '${ y -> y + 1 }', '${ y -> x }'])}, ${pick(['2', 'x', 'true'])}) }, a)`);
    out.unshift(...fns.flatMap(f => [f, '']));
    for (let i = 1 + r.int(3); i > 0; i--) print(pick([`m${pick([n - 1, r.int(n)])}()(${use()})`, `apply(m${n - 1}(), ${use()})`, `use(m${n - 1}(), ${use()})`]));
  }
  return `${HEAD}${out.join('\n')}\n`;
}

export interface Ring { names: string[]; things: string[]; uses: string[] }

/** `text` writes a program: `order` of the things, `uses` by their numbers, `named` as functions and not as lambdas, `rename` for their names. */
export function ringText(g: Ring, how: { order?: number[]; uses?: number[]; named?: boolean; rename?: string[] } = {}): string {
  const order = how.order ?? g.names.map((_, i) => i), uses = (how.uses ?? g.uses.map((_, i) => i)).map(i => g.uses[i]);
  const kinds = '  let int ki = 2\n  let float kf = 1.25\n  let u8 ku = 3\n  let s16 ks = 4\n  let f64 kd = 0.5\n';
  const things = order.map(i => how.named ? `fn ${g.names[i]}(${g.things[i].replace(' -> ', ')\n  return ')}\n` : `  let ${g.names[i]} = \${ ${g.things[i]} }\n`).join(how.named ? '\n' : '');
  const text = how.named ? `fn main()\n${kinds}${uses.join('')}\n${things}` : `fn main()\n${kinds}${things}${uses.join('')}`;
  return HEAD + (how.rename ? g.names.reduce((s, n, i) => s.replace(new RegExp(`\\b${n}\\b`, 'g'), how.rename![i]), text) : text);
}

export function ring(seed: number): Ring {
  const r = new Random(seed), pick = <T,>(a: T[]) => a[r.int(a.length)], names = ['first', 'second', 'third'].slice(0, 1 + r.int(3)), values = ['x', 'y'].slice(0, 1 + r.int(2));
  const given = names.map((_, i) => `g${i}`), type = () => pick(['int', 'float', 'u8', 's16', 'f64']), number = () => pick(['1', '1', '2', '3', '7', '1.5', '2.0']);
  const call = (args: () => string) => `${pick(given)}(${given.join(', ')}, n - 1, ${values.map(args).join(', ')})`;
  let inner = 0;
  const expr = (d: number): string => {
    const o = r.int(12), sub = () => expr(d - 1);
    if (d <= 0 || o < 4) return r.int(5) < 3 ? pick(values) : number();
    if (o < 7) return `(${sub()} ${pick(['+', '*', '-', pick(['/', 'div'])])} ${sub()})`;
    if (o < 8) return `(${sub()} < ${sub()} ? ${sub()} : ${sub()})`;
    if (o < 9) return `to<${type()}>(${sub()})`;
    if (o > 9) return call(sub);
    const z = `z${inner++}`;
    return `\${ ${z} -> ${z} + ${sub()} }(${sub()})`;
  };
  const next = () => call(() => r.int(2) ? pick(values) : expr(1));
  const things = names.map(() => `${given.join(', ')}, ${r.int(3) ? 'int ' : ''}n, ${values.join(', ')} -> n <= 0 ? ${expr(1)} : ${pick([next, () => `${next()} + ${expr(1)}`, () => `(${expr(1)} < ${expr(1)} ? ${next()} : ${next()})`,
    () => `(${next()} < ${expr(1)} ? ${next()} : ${expr(1)})`, () => `${next()} * ${next()}`, () => `to<${type()}>(${next()} ${pick(['/', 'div'])} 2) + x`, () => `(${next()} ${pick(['/', 'div'])} 2 == 0 ? x : x + x)`])()}`);
  const uses = Array.from({ length: 1 + r.int(3) }, (_, i) => `  let ${r.int(5) < 2 ? type() + ' ' : ''}r${i} = ${pick(names)}(${names.join(', ')}, ${r.int(4)}, ${values.map(() => r.int(4) ? pick(['ki', 'kf', 'ku', 'ks', 'kd']) : number()).join(', ')})\n  do print(r${i})\n`);
  return { names, things, uses };
}
