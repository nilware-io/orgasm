/**
 * Random programs.
 *
 * `typed` makes programs that are correct by construction. It chooses the type of every expression
 * first and then writes text that must give this type, leaving types out wherever something else
 * decides them. It returns the types of the names in `main`, so the checker is compared with
 * something that was not computed by a solver. A generic parameter is a type variable with a kind
 * (what the body may do with it); calls choose a real type of that kind.
 *
 * `wild` writes text without looking at types. Most of it is wrong. It reaches corners that the
 * first one does not think of: numbers that are decided far away, functions that call themselves
 * with odd arguments, lambdas given to themselves.
 */
import { Random } from '../src/solve.ts';
import { HEAD } from './helpers.ts';

export const WHOLES = ['s8', 's16', 's32', 's64', 'u8', 'u16', 'u32', 'u64'];
export const NUMBERS = [...WHOLES, 'f32', 'f64'];
type Kind = 'any' | 'equal' | 'number' | 'whole' | 'fraction';

interface Scheme { name: string; params: string[]; kinds: Map<string, Kind>; result: string; lambda: boolean }
interface Var { name: string; type: string; set: boolean; counter?: boolean }

export interface Typed { text: string; types: Map<string, string> }

class Writer {
  r: Random; fns: Scheme[] = []; kinds = new Map<string, Kind>(); named = new Set<string>(); vars: Var[] = []; schemes: Scheme[] = []; n = 0; out: string[] = [];
  inLambda = false; loops = 0; types = new Map<string, string>();
  constructor(seed: number) { this.r = new Random(seed); }
  pick<T>(a: T[]): T { return a[this.r.int(a.length)]; }
  chance(p: number): boolean { return this.r.next() < p; }
  kind(t: string): Kind | 'bool' | 'option' {
    if (WHOLES.includes(t)) return 'whole';
    if (t === 'f32' || t === 'f64') return 'fraction';
    return t === 'bool' ? 'bool' : t.startsWith('option<') ? 'option' : this.kinds.get(t)!;
  }
  numeric(t: string): boolean { return ['whole', 'fraction', 'number'].includes(this.kind(t)); }
  spell(t: string): string { return t === 's32' && this.chance(0.7) ? 'int' : t === 'f32' && this.chance(0.7) ? 'float' : t; }
  canWrite(t: string): boolean { return !this.kinds.has(t) || this.named.has(t); }

  literal(t: string): string {
    const k = this.kind(t);
    if (k === 'fraction' && this.chance(0.6)) return this.pick(['0.5', '1/4', '2.75', '1e3', '-0.1', '1/3', '3.0', '1e-3']);
    if (t === 'u64' && this.chance(0.2)) return '18446744073709551615';
    if (t === 's64' && this.chance(0.2)) return '-9223372036854775808';
    if (t === 's32' && this.chance(0.2)) return this.pick(['2147483647', '-2147483648', '100000']);
    if (t === 'f32' && this.chance(0.1)) return '16777216';
    if ((t[0] === 's' || t[0] === 'f') && this.chance(0.3)) return `-${1 + this.r.int(100)}`;
    return this.chance(0.05) ? '0x1F' : String(this.r.int(101));
  }
  ofType(t: string): Var[] { return this.vars.filter(v => v.type === t && !(this.inLambda && (v.set || v.counter))); }

  /** An expression of type `t`. With `sure`, something in it says so. */
  expr(t: string, d: number, sure: boolean): string {
    const vars = this.ofType(t), k = this.kind(t);
    for (let tries = 0; tries < 20; tries++) {
      const q = this.r.int(12);
      if (q < 3 && vars.length) return this.pick(vars).name;
      if (q < 4 && !sure && this.numeric(t)) return this.literal(t);
      if (d <= 0) {
        if (vars.length) return this.pick(vars).name;
        if (!sure) return this.last(t);
        if (this.canWrite(t) && this.numeric(t)) return `to<${this.spell(t)}>(${this.literal(t)})`;
        break;
      }
      const two = (): [string, string] => {
        const first = !sure || this.chance(0.5);
        return this.chance(0.5) && !sure ? [this.expr(t, d - 1, false), this.expr(t, d - 1, true)]
          : [this.expr(t, d - 1, first && sure), this.expr(t, d - 1, !first && sure || !sure)];
      };
      if (q < 7 && this.numeric(t)) {
        const op = this.pick(k === 'whole' ? ['+', '-', '*', 'div', '%', '+'] : k === 'fraction' ? ['+', '-', '*', '/'] : ['+', '-', '*']);
        if (['/', 'div', '%'].includes(op) && this.chance(0.8)) return `(${this.expr(t, d - 1, true)} ${op} ${this.chance(0.02) ? 0 : 1 + this.r.int(9)})`;
        const [a, b] = two();
        return `(${a} ${op} ${b})`;
      }
      if (q === 7 && this.numeric(t)) return this.chance(0.5) ? `-${this.unary(t, d, sure)}` : `(${this.expr(t, d - 1, sure)})`;
      if (q === 8 && this.numeric(t) && this.canWrite(t)) {
        const from = this.pick([...NUMBERS, ...this.vars.map(v => v.type)].filter(x => this.numeric(x)));
        return `to<${this.spell(t)}>(${this.expr(from, d - 1, true)})`;
      }
      if (q === 9) {
        const [a, b] = two();
        return `(${this.expr('bool', d - 1, false)} ? ${a} : ${b})`;
      }
      if (q >= 10) {
        const c = this.call(t, d);
        if (c) return c;
      }
      if (t === 'bool') return this.bool(d);
      if (k === 'option' && q < 8) {
        const inner = t.slice(7, -1);
        return !sure && this.chance(0.3) ? 'none' : `some(${this.expr(inner, d - 1, sure)})`;
      }
    }
    return this.last(t);
  }
  unary(t: string, d: number, sure: boolean): string {
    const e = this.expr(t, d - 1, sure || this.numeric(t));
    return /^[a-z$]/.test(e) ? e : `(${e})`;
  }
  /** Always possible: a variable, or a value written with its type. */
  last(t: string): string {
    const vars = this.ofType(t);
    if (vars.length) return this.pick(vars).name;
    if (t === 'bool') return this.pick(['true', 'false']);
    if (this.kind(t) === 'option') return `some(${this.last(t.slice(7, -1))})`;
    if (this.numeric(t) && this.canWrite(t)) return `to<${this.spell(t)}>(${this.literal(t)})`;
    throw new Error(`nothing has the type ${t}`);
  }
  bool(d: number): string {
    const q = this.r.int(8);
    if (q < 4) {
      const t = this.pick([...NUMBERS, ...this.vars.map(v => v.type)].filter(x => this.numeric(x)));
      const [a, b] = this.chance(0.5) ? [true, false] : [false, true];
      return `(${this.expr(t, d - 1, a)} ${this.pick(['<', '<=', '>', '>=', '==', '!='])} ${this.expr(t, d - 1, b)})`;
    }
    if (q === 4) return `(${this.expr('bool', d - 1, false)} ${this.pick(['&&', '||', '==', '!='])} ${this.expr('bool', d - 1, false)})`;
    if (q === 5) return `!${this.unary('bool', d, false)}`;
    const o = this.vars.filter(v => !(this.inLambda && v.set) && (this.kind(v.type) === 'option' || this.kind(v.type) === 'equal'));
    if (!o.length) return this.last('bool');
    const v = this.pick(o);
    if (this.kind(v.type) === 'equal') return `(${v.name} == ${this.r.int(101)})`;
    const inner = v.type.slice(7, -1);
    return this.pick([`(${v.name} == ${this.expr(inner, d - 1, false)})`, `(${v.name} != ${this.expr(v.type, d - 1, false)})`, `(${v.name} == none)`]);
  }
  real(kind: Kind): string {
    const n = this.pick(NUMBERS);
    if (kind === 'any') return this.pick([n, n, 'bool', `option<${n}>`]);
    if (kind === 'equal') return this.pick([n, `option<${n}>`]);
    return kind === 'number' ? n : kind === 'whole' ? this.pick(WHOLES) : this.pick(['f32', 'f64']);
  }
  accepts(kind: Kind, t: string): boolean {
    const k = this.kind(t);
    if (kind === 'any') return true;
    if (kind === 'equal') return this.numeric(t) || k === 'option' && t !== 'option<bool>' || k === 'equal';
    if (kind === 'number') return this.numeric(t);
    return k === kind;
  }
  /** A call that gives `t`, or null. */
  call(t: string, d: number): string | null {
    const usable = [...this.fns, ...this.schemes].filter(f => f.result === t || f.kinds.has(f.result) && this.accepts(f.kinds.get(f.result)!, t));
    if (!usable.length) return null;
    return this.use(this.pick(usable), t, d);
  }
  use(f: Scheme, t: string | null, d: number): string | null {
    const real = new Map<string, string>();
    if (t && f.kinds.has(f.result)) real.set(f.result, t);
    const args: string[] = [];
    for (const p of f.params) {
      if (p.startsWith('->')) {
        const of = p.slice(2), have = real.get(of) ?? this.real(f.kinds.get(of)!);
        real.set(of, have);
        const g = [...this.fns, ...this.schemes].filter(s => s.params.length === 1 && s.result === s.params[0] && s.kinds.has(s.result) && this.accepts(s.kinds.get(s.result)!, have));
        args.push(g.length && this.chance(0.6) ? this.pick(g).name : this.numeric(have) ? this.pick(['${ $0 + $0 }', '${ $0 * 2 }', '${ -$0 }']) : '${ $0 }');
        continue;
      }
      const have = f.kinds.has(p) ? real.get(p) ?? this.pick([this.real(f.kinds.get(p)!), ...this.vars.map(v => v.type).filter(x => this.accepts(f.kinds.get(p)!, x))]) : p;
      if (f.kinds.has(p)) real.set(p, have);
      args.push(this.expr(have, d - 1, f.kinds.has(p)));
    }
    return `${f.name}(${args.join(', ')})`;
  }

  line(depth: number, text: string): void { this.out.push('  '.repeat(depth) + text); }
  fresh(): string { return `v${this.n++}`; }
  block(depth: number, size: number, d: number): void {
    const keep = this.vars.length, lambdas = this.schemes.length;
    for (let i = 0; i < size; i++) this.stmt(depth, d);
    this.vars.length = keep;
    this.schemes.length = lambdas;
  }
  pool(): string[] { return [this.pick(NUMBERS), this.pick(NUMBERS), 'bool', `option<${this.pick(NUMBERS)}>`, ...this.vars.map(v => v.type)].filter(t => this.kind(t) !== 'any' && this.kind(t) !== 'equal' || this.ofType(t).length); }
  stmt(depth: number, d: number): void {
    const q = this.r.int(16);
    if (q < 6) {
      const t = this.pick(this.pool()), name = this.fresh(), set = this.chance(0.5);
      const written = this.canWrite(t) && this.chance(0.35);
      const type = t.startsWith('option') ? `option<${this.spell(t.slice(7, -1))}>` : this.spell(t);
      this.line(depth, `${set ? 'var' : 'let'} ${written ? type + ' ' : ''}${name} = ${this.expr(t, d, !written)}`);
      this.vars.push({ name, type: t, set });
      this.types.set(name, t);
    } else if (q < 8) {
      const v = this.vars.filter(v => v.set);
      if (!v.length) return this.stmt(depth, d);
      const x = this.pick(v), op = this.numeric(x.type) && this.chance(0.6) ? this.pick(['+=', '-=', '*=', this.kind(x.type) === 'fraction' ? '/=' : this.kind(x.type) === 'whole' ? 'div=' : '+=']) : '=';
      this.line(depth, `${x.name} ${op} ${this.expr(x.type, d, false)}`);
    } else if (q < 11) {
      const t = this.pick(this.pool().filter(t => this.numeric(t) || t === 'bool'));
      if (this.chance(0.04)) this.line(depth, `do (${this.expr('bool', d, false)} ? print : print)(${this.expr(t, d, true)})`);
      else this.line(depth, `do print(${this.expr(t, d, true)})`);
    } else if (q < 13 && depth < 4) {
      const n = 1 + this.r.int(2);
      for (let i = 0; i < n; i++) {
        this.line(depth, `${i ? 'elif' : 'if'} ${this.expr('bool', d, false)}`);
        this.block(depth + 1, 1 + this.r.int(2), d - 1);
      }
      if (this.chance(0.5)) {
        this.line(depth, 'else');
        this.block(depth + 1, 1 + this.r.int(2), d - 1);
      }
      if (this.loops && this.chance(0.3)) {
        this.line(depth, `if ${this.expr('bool', 1, false)}`);
        this.line(depth + 1, this.pick(['break', 'continue']));
      }
    } else if (q === 13 && depth < 3) {
      const name = this.fresh(), t = this.pick(WHOLES);
      this.line(depth, `for ${name} in ${this.chance(0.5) ? '0' : `to<${t}>(${this.r.int(3)})`} .. to<${t}>(${this.r.int(5)})`);
      this.vars.push({ name, type: t, set: false });
      this.types.set(name, t);
      this.loops++;
      this.block(depth + 1, 1 + this.r.int(3), d - 1);
      this.loops--;
      this.vars.pop();
    } else if (q === 14 && depth < 3) {
      const name = this.fresh(), t = this.pick(WHOLES);
      this.line(depth, `var ${t} ${name} = 0`);
      this.line(depth, `while ${name} < ${1 + this.r.int(4)}${this.chance(0.5) ? ` && ${this.expr('bool', d, false)}` : ''}`);
      this.line(depth + 1, `${name} += 1`);
      this.vars.push({ name, type: t, set: false, counter: true });
      this.loops++;
      this.block(depth + 1, 1 + this.r.int(3), d - 1);
      this.loops--;
      this.vars.pop();
    } else if (!this.inLambda) this.lambda(depth);
  }
  /** Many steps of a fraction on values that no compiler computes in advance; shows fused steps. */
  mill(depth: number): void {
    const x = this.fresh(), i = this.fresh(), t = this.pick(['f32', 'f64']), n = () => `0.${1 + this.r.int(9)}${1 + this.r.int(9)}`;
    this.line(depth, `var ${t} ${x} = ${n()}`);
    this.line(depth, `for ${i} in 0 .. ${50 + this.r.int(200)}`);
    this.line(depth + 1, `${x} = (${x} * 1${n().slice(1)} + ${n()}) * (${n()} - ${x} * ${n()}) + ${x} * ${n()}`);
    this.line(depth, `do print(${x})`);
  }
  /** Fractions that come from whole numbers, often zero, so that the sign of zero shows. */
  zeros(depth: number): void {
    const t = this.pick(['f32', 'f64']), w = this.fresh();
    this.line(depth, `var ${this.pick(['s32', 'u8', 's64'])} ${w} = ${this.r.int(3) ? 0 : 1}`);
    const e = (d: number): string => {
      if (d === 0) return this.pick([`to<${t}>(${w})`, `to<${t}>(${w})`, `to<${t}>(0)`, `to<${t}>(${1 + this.r.int(3)})`]);
      return this.pick([() => `-${e(d - 1)}`, () => `to<${t}>(to<${t === 'f32' ? 'f64' : 'f32'}>(${e(d - 1)}))`,
        ...['+', '-', '-', '*', '/'].map(op => () => `(${e(d - 1)} ${op} ${e(d - 1)})`)])();
    };
    for (let i = 0; i < 3; i++) this.line(depth, `do print(${e(1 + this.r.int(3))})`);
  }
  lambda(depth: number): void {
    const name = this.fresh(), pins = 1 + this.r.int(2), vars = [...this.vars], before = this.inLambda;
    const params = Array.from({ length: pins }, (_, i) => `L${this.n++}`.replace(/$/, i ? 'b' : 'a'));
    const kinds = new Map<string, Kind>(params.map(p => [p, this.pick(['number', 'whole', 'fraction', 'any', 'equal'] as Kind[])]));
    kinds.forEach((k, p) => this.kinds.set(p, k));
    params.forEach((p, i) => this.vars.push({ name: `$${i}`, type: p, set: false }));
    this.inLambda = true;
    const result = this.pick([params[0], params[0], 'bool', this.pick(NUMBERS)]);
    let body = this.expr(result, 2, true);
    const own = (s: string) => s.replace(/\$\{[^{}]*\}/g, '');
    if (pins === 2 && !own(body).includes('$1')) body = `((${this.bool(1)} || true) ? ${body} : ${this.expr(result, 1, true)})`;
    this.inLambda = before;
    this.vars = vars;
    const used = Math.max(-1, ...[...own(body).matchAll(/\$(\d)/g)].map(m => Number(m[1]))) + 1;
    if (used >= 1 && this.chance(0.4)) {
      const names = Array.from({ length: used }, () => `a${this.n++}`);
      const parts = body.split(/(\$\{[^{}]*\})/).map(s => s.startsWith('${') ? s : s.replace(/\$(\d)/g, (_, i) => names[Number(i)]));
      body = `${names.join(', ')} -> ${parts.join('')}`;
    }
    this.line(depth, `let ${name} = \${ ${body} }`);
    if (used >= 1 && used <= pins && !(kinds.has(result) && params.indexOf(result) >= used))
      this.schemes.push({ name, params: params.slice(0, used), kinds: new Map([...kinds].slice(0, used)), result, lambda: true });
  }

  function(i: number): void {
    const name = `g${i}`, r = this.r, style = r.int(6);
    this.vars = [];
    this.schemes = [];
    this.kinds = new Map();
    this.named = new Set();
    const T = `A${i}`, U = `B${i}`, kindT = this.pick(['number', 'number', 'whole', 'fraction', 'any', 'equal'] as Kind[]);
    const kinds = new Map<string, Kind>([[T, kindT]]), names = this.chance(0.4), params = [T];
    if (this.chance(0.4)) params.push(T);
    if (this.chance(0.3)) {
      params.push(U);
      kinds.set(U, this.pick(['number', 'any'] as Kind[]));
    }
    if (this.chance(0.3)) params.push(this.pick([...NUMBERS, 'bool']));
    if (style === 5) {
      this.fns.push({ name, params: ['->' + T, T], kinds: new Map([[T, 'number']]), result: T, lambda: false });
      this.line(0, `fn ${name}(f, p0)`);
      if (this.chance(0.5)) this.line(1, 'do print(f(p0))');
      this.line(1, this.pick(['return f(p0)', 'return f(f(p0))', 'let y = f(p0)\n  return f(y)', 'return p0 + f(p0)']));
      this.out.push('');
      return;
    }
    kinds.forEach((k, t) => {
      this.kinds.set(t, k);
      if (names) this.named.add(t);
    });
    const result = this.pick([T, T, 'bool', this.pick(NUMBERS)]);
    const loop = style === 4 ? this.pick(WHOLES) : null;
    const text = params.map((p, j) => `${this.kinds.has(p) ? names ? p + ' ' : '' : p + ' '}p${j}`);
    if (loop) text.unshift(this.chance(0.5) ? `${loop} n` : 'n');
    this.line(0, `fn ${names && this.chance(0.5) || !this.kinds.has(result) && this.chance(0.5) ? this.kinds.has(result) && !names ? '' : result + ' ' : ''}${name}${names ? `<${[...kinds.keys()].join(', ')}>` : ''}(${text.join(', ')})`);
    params.forEach((p, j) => this.vars.push({ name: `p${j}`, type: p, set: false }));
    if (loop) {
      this.line(1, 'if n <= 0');
      this.line(2, `return ${this.expr(result, 1, true)}`);
    }
    for (let j = r.int(4); j > 0; j--) this.stmt(1, 2);
    if (loop) {
      const again = `${name}(n - 1, ${params.map(p => this.expr(p, 1, true)).join(', ')})`;
      this.line(1, `return ${this.numeric(result) && this.chance(0.6) ? `${this.expr(result, 1, false)} ${this.pick(['+', '*', '-'])} ${again}` : again}`);
    } else this.line(1, `return ${this.expr(result, 2, true)}`);
    this.out.push('');
    if (!loop) this.fns.push({ name, params, kinds, result, lambda: false });
    else this.rounds.push({ name, params, kinds, result, lambda: false });
  }
  rounds: Scheme[] = [];
  program(): Typed {
    const n = 1 + this.r.int(5);
    for (let i = 0; i < n; i++) this.function(i);
    this.vars = [];
    this.schemes = [];
    this.kinds = new Map();
    this.named = new Set();
    this.types = new Map();
    this.line(0, 'fn main()');
    for (let i = 4 + this.r.int(5); i > 0; i--) this.stmt(1, 3);
    if (this.chance(0.3)) this.mill(1);
    if (this.chance(0.5)) this.zeros(1);
    for (const f of [...this.fns, ...this.rounds]) for (let i = 1 + this.r.int(2); i > 0; i--) {
      let e = this.use(f, null, 2)!;
      if (this.rounds.includes(f)) e = e.replace('(', `(to<${this.typeOfN(f)}>(${this.r.int(5)}), `);
      const name = this.fresh();
      this.line(1, `let ${name} = ${e}`);
      this.line(1, `do print(${name} == ${name})`);
    }
    return { text: HEAD + this.out.join('\n') + '\n', types: this.types };
  }
  typeOfN(f: Scheme): string {
    const head = this.out.find(l => l.includes(` ${f.name}(`) && l.startsWith('fn ') || l.includes(` ${f.name}<`) && l.startsWith('fn '))!;
    return /\((\w+) n[,)]/.exec(head)?.[1] ?? this.pick(WHOLES);
  }
}

export const typed = (seed: number): Typed => new Writer(seed).program();

const KINDS = ['int', 'float', 'u8', 'u64', 'f64', 'bool', 's16', 'option<int>'];

export function wild(seed: number): string {
  let named = 0;
  const r = new Random(seed), pick = <T,>(a: T[]) => a[r.int(a.length)];
  const fns = Array.from({ length: 1 + r.int(4) }, (_, i) => ({ name: `g${i}`, n: 1 + r.int(2) }));
  const number = () => pick(['1', '3', '2.5', '0', '1/2', '200', '7', '300']);
  const expr = (v: string[], f: typeof fns, d: number): string => {
    const k = r.next(), again = () => expr(v, f, d - 1);
    if (d <= 0 || k < 0.22) return r.next() < 0.6 ? pick(v) : number();
    if (k < 0.55) return `(${again()} ${pick(['+', '-', '*', '/', 'div', '%'])} ${again()})`;
    if (k < 0.62) return `to<${pick(['f32', 'u8', 'int', 'f64'])}>(${pick(v)})`;
    if (k < 0.70) return `(${again()} ${pick(['<', '==', '!=', '>='])} ${again()} ? ${again()} : ${again()})`;
    if (k < 0.76) return `\${ $0 ${pick(['+', '*', '=='])} ${pick([...v, '1', '$0', '$1'])} }`;
    if (k < 0.765) return `\${ q${++named} -> ${pick([`\${ q${named}${pick([' + $0', ' == $0', '($0)'])} }`, `q${named} * ${again()}`, '7'])} }`;
    if (k < 0.78) return f.length ? `\${ ${pick(f).name}($0) }` : `\${ $0($0) }`;
    if (k < 0.84) return `${pick(v)}(${again()})`;
    if (k < 0.87) return pick([`some(${again()})`, 'none', `-(${again()})`]);
    if (!f.length) return number();
    const g = pick(f);
    return `${g.name}(${Array.from({ length: g.n }, () => r.next() < 0.85 ? again() : pick(['${ $0 + $0 }', '${ $0 }', g.name])).join(', ')})`;
  };
  const out: string[] = [];
  fns.forEach(({ name, n }, at) => {
    const v = Array.from({ length: n }, (_, i) => `p${i}`), mine = r.next() < 0.3 ? fns : fns.slice(0, at);
    const whole = r.next() < 0.1, head = v.map(p => `${whole || r.next() < 0.15 ? pick(KINDS) + ' ' : ''}${p}`).join(', ');
    out.push(`fn ${whole ? pick(KINDS) + ' ' : ''}${name}(${head})`);
    const settable: string[] = [];
    for (let i = r.int(4); i > 0; i--) {
      const q = r.next(), x = `v${i}`;
      if (q < 0.55) {
        const word = pick(['let', 'var', 'var']);
        out.push(`  ${word} ${x} = ${expr(v, mine, 2)}`);
        v.push(x);
        if (word === 'var') settable.push(x);
      } else if (q < 0.65) out.push(`  for i${i} in 0 .. ${pick(v)}`, `    do print(i${i})`);
      else if (q < 0.75) out.push(`  if ${pick(v)} < ${number()}`, `    return ${expr(v, mine, 1)}`);
      else if (settable.length) out.push(`  ${pick(settable)} ${pick(['=', '+=', '='])} ${expr(v, mine, 1)}`);
    }
    out.push(`  return ${expr(v, mine, 2)}`, '');
  });
  out.push('fn main()');
  for (let i = 0; i < 3; i++) {
    const g = pick(fns);
    out.push(`  let r${i} = ${g.name}(${Array.from({ length: g.n }, () => pick(['1', '2.5', '1', '3', '${ $0 + 1 }', 'some(2)'])).join(', ')})`);
  }
  return `${HEAD}${out.join('\n')}\n`;
}

/** Lambdas that call themselves or each other through a parameter, with numbers and values as arguments. */
export function rounds(seed: number): string {
  const r = new Random(seed), pick = <T,>(a: T[]) => a[r.int(a.length)], pins = 3 + r.int(2);
  const number = () => pick(['1', '2', '200', '300', '2.5', '1/2', '3000000000']);
  const expr = (d: number): string => {
    const k = r.int(9);
    if (d <= 0 || k < 3) return r.int(3) ? `$${2 + r.int(pins - 2)}` : number();
    if (k < 6) return `(${expr(d - 1)} ${pick(['+', '*', '-', pick(['/', 'div'])])} ${expr(d - 1)})`;
    if (k === 6) return `to<${pick(['int', 'u8', 'float', 'f64'])}>(${expr(d - 1)})`;
    if (k === 7) return `(${expr(d - 1)} ${pick(['<', '=='])} ${expr(d - 1)} ? ${expr(d - 1)} : ${expr(d - 1)})`;
    return `$0($0, $1 - 1, ${Array.from({ length: pins - 2 }, () => expr(d - 2)).join(', ')})`;
  };
  const again = (f = '$0') => `${f}(${f}, $1 - 1, ${Array.from({ length: pins - 2 }, () => expr(1)).join(', ')})`;
  const last = `$${pins - 1}`, body = `$1 <= 0 ? ${expr(2)} : ${pick([again(), again(), `(${again()} == ${expr(1)} ? ${expr(1)} : ${expr(1)})`, `(${again()} + ${expr(1)})`, `to<int>(${again()})`])}`;
  const out = [`fn main()`, `  let ${pick(['u8', 's64', 'float', 'int'])} k = 3`, `  let g = \${ ${body.includes(last) ? body : `(${last} == ${last} ? (${body}) : ${expr(1)})`} }`];
  for (let i = 1 + r.int(3); i > 0; i--) {
    const call = `g(g, ${r.int(3)}, ${Array.from({ length: pins - 2 }, () => r.int(2) ? 'k' : number()).join(', ')})`;
    out.push(pick([`  do print(${call})`, `  do print(${call})`, `  let ${pick(['float', 'int', 'u8'])} x${i} = ${call}`, `  do print(${call} == k)`]));
  }
  return `${HEAD}${out.join('\n')}\n`;
}
