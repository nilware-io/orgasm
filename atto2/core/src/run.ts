/**
 * The interpreter: the rules of language.md 11.5, on finished types.
 *
 * It walks the text of an instance and takes types and called instances from the checker. It shares
 * no code with the generator. Whole numbers are BigInt, fractions are JavaScript numbers that are
 * rounded to f32 after each step where the type is f32.
 *
 * `steps` and `depth` bound a run. A program that reaches one, or the end of the stack, has no
 * result; it is not an error of the program.
 */
import { bits, exactOf, isWhole, range, showFraction, toFraction } from './number.ts';
import type { Checked, Instance } from './check.ts';
import type { Type } from './solve.ts';
import type { Expr, Local, Stmt } from './syntax.ts';

interface Closure { copies: Map<Local, Value> }
interface Option_ { has: boolean; value?: Value }
export type Value = bigint | number | boolean | Closure | Option_ | undefined;

export class Stopped extends Error { }
export class Unfinished extends Error { }

export function wrap(x: bigint, t: string): bigint {
  return t[0] === 'u' ? BigInt.asUintN(bits(t), x) : BigInt.asIntN(bits(t), x);
}

export function arith(op: string, a: Value, b: Value, t: string): Value {
  if (isWhole(t)) {
    const [x, y] = [a as bigint, b as bigint];
    if ((op === 'div' || op === '%') && y === 0n) throw new Stopped('division by zero');
    return wrap(op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : op === 'div' ? x / y : x % y, t);
  }
  const [x, y] = [a as number, b as number];
  const r = op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : x / y;
  return t === 'f32' ? Math.fround(r) : r;
}

export function convert(x: Value, from: string, to: string): Value {
  if (isWhole(from)) return isWhole(to) ? wrap(x as bigint, to) : toFraction({ n: x as bigint, d: 1n }, to);
  const f = x as number;
  if (!isWhole(to)) return to === 'f32' ? Math.fround(f) : f;
  if (Number.isNaN(f)) return 0n;
  const [low, high] = range(to);
  if (!Number.isFinite(f)) return f > 0 ? high : low;
  const n = exactOf(Math.trunc(f)).n;
  return n < low ? low : n > high ? high : n;
}

export function show(x: Value, t: string): string {
  return t === 'bool' || isWhole(t) ? String(x) : showFraction(x as number, t);
}

function equal(a: Value, b: Value, s: Type, t: Type): boolean {
  if (s.head !== 'option' && t.head !== 'option') return a === b;
  const x = s.head === 'option' ? a as Option_ : { has: true, value: a }, y = t.head === 'option' ? b as Option_ : { has: true, value: b };
  return x.has === y.has && (!x.has || x.value === y.value);
}

interface Frame { i: Instance; vars: Map<string, Value>; copies: Map<Local, Value>; pins: Value[]; result: Value }

export interface Outcome { lines: string[]; stopped: string | null }

class Machine {
  c: Checked; lines: string[] = []; left: number; depth: number;
  constructor(c: Checked, steps: number, depth: number) {
    this.c = c;
    this.left = steps;
    this.depth = depth;
  }
  step(): void { if (--this.left < 0) throw new Unfinished('steps'); }
  call(i: Instance, self: Value, args: Value[]): Value {
    if (--this.depth < 0) throw new Unfinished('depth');
    const f: Frame = { i, vars: new Map(), copies: (self as Closure)?.copies ?? new Map(), pins: args, result: undefined };
    if (i.fn) {
      i.fn.params.forEach((p, n) => f.vars.set(p.id, args[n]));
      this.block(i.fn.body, f);
    } else {
      i.lambda!.params?.forEach((p, n) => f.vars.set(p.id, args[n]));
      f.result = this.expr(i.lambda!.body, f);
    }
    this.depth++;
    return f.result;
  }
  expr(e: Expr, f: Frame): Value {
    this.step();
    const type = (x: Expr) => f.i.types.get(x.id)!;
    if (e.exact) {
      const t = type(e).head;
      return isWhole(t) ? e.exact.n : toFraction(e.exact, t);
    }
    switch (e.k) {
      case 'bool': return e.value;
      case 'name': return e.local ? f.copies.has(e.local) ? f.copies.get(e.local) : f.vars.get(e.local.key) : { copies: new Map() };
      case 'pin': return f.pins[e.n];
      case 'paren': return this.expr(e.a, f);
      case 'neg': {
        const t = type(e).head, a = this.expr(e.a, f);
        return isWhole(t) ? wrap(-(a as bigint), t) : -(a as number);
      }
      case 'not': return !this.expr(e.a, f);
      case 'some': return { has: true, value: this.expr(e.a, f) };
      case 'none': return { has: false };
      case 'choice': return this.expr(e.c, f) ? this.expr(e.a, f) : this.expr(e.b, f);
      case 'lambda': return { copies: new Map(e.copies.map(l => [l, f.copies.has(l) ? f.copies.get(l) : f.vars.get(l.key)])) };
      case 'to': return convert(this.expr(e.a, f), type(e.a).head, type(e).head);
      case 'binary': {
        if (e.op === '&&') return this.expr(e.a, f) && this.expr(e.b, f);
        if (e.op === '||') return this.expr(e.a, f) || this.expr(e.b, f);
        const a = this.expr(e.a, f), b = this.expr(e.b, f);
        switch (e.op) {
          case '==': return equal(a, b, type(e.a), type(e.b));
          case '!=': return !equal(a, b, type(e.a), type(e.b));
          case '<': return a! < b!;
          case '<=': return a! <= b!;
          case '>': return a! > b!;
          case '>=': return a! >= b!;
        }
        return this.at(e.line, () => arith(e.op, a, b, type(e).head));
      }
      case 'call': {
        const self = this.expr(e.f, f), args = e.args.map(a => this.expr(a, f)), to = f.i.calls.get(e.id)!;
        if (!to.print) return this.call(to.to, self, args);
        this.lines.push(show(args[0], type(e.args[0]).head));
        return undefined;
      }
    }
    throw new Error(`the interpreter met ${e.k}`);
  }
  at<T>(line: number, f: () => T): T {
    try {
      return f();
    } catch (e) {
      if (e instanceof Stopped && !e.message.includes(' at ')) throw new Stopped(`${e.message} at ${this.c.unit.name}:${line}`);
      throw e;
    }
  }
  block(body: Stmt[], f: Frame): 'return' | 'break' | 'continue' | null {
    for (const s of body) {
      const end = this.stmt(s, f);
      if (end) return end;
    }
    return null;
  }
  stmt(s: Stmt, f: Frame): 'return' | 'break' | 'continue' | null {
    this.step();
    switch (s.k) {
      case 'let': case 'var': if (s.local!.kind !== 'number') f.vars.set(s.id, this.expr(s.e, f)); return null;
      case 'set': {
        const key = s.local!.key, v = this.expr(s.e, f);
        const t = f.i.types.get(key)!.head;
        f.vars.set(key, s.op === '=' ? v : this.at(s.line, () => arith(s.op.slice(0, -1), f.vars.get(key), v, t)));
        return null;
      }
      case 'do': this.expr(s.e, f); return null;
      case 'return': if (s.e) f.result = this.expr(s.e, f); return 'return';
      case 'break': case 'continue': return s.k;
      case 'if': {
        for (const a of s.arms) if (this.expr(a.e, f)) return this.block(a.body, f);
        return s.other ? this.block(s.other.body, f) : null;
      }
      case 'while':
        while (this.expr(s.e, f)) {
          const end = this.block(s.body, f);
          if (end === 'break') break;
          if (end === 'return') return end;
        }
        return null;
      case 'for': {
        const a = this.expr(s.a, f) as bigint, b = this.expr(s.b, f) as bigint;
        for (let i = a; i < b; i++) {
          this.step();
          f.vars.set(s.id, i);
          const end = this.block(s.body, f);
          if (end === 'break') break;
          if (end === 'return') return end;
        }
        return null;
      }
      case 'note': case 'bad': return null;
    }
  }
}

export function run(c: Checked, limits: { steps?: number; depth?: number } = {}): Outcome {
  if (c.errors.length || c.stopped || !c.main) throw new Error('only a program without errors, with a main, can run');
  const m = new Machine(c, limits.steps ?? Infinity, limits.depth ?? Infinity);
  try {
    m.call(c.main, undefined, []);
    return { lines: m.lines, stopped: null };
  } catch (e) {
    if (e instanceof Stopped) return { lines: m.lines, stopped: e.message };
    if (e instanceof RangeError) throw new Unfinished('depth');
    throw e;
  }
}
