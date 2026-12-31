/**
 * The solver: finds the types of one body, or of a few bodies that call each other.
 *
 * State
 * =====
 * Places with the same type are one class (union-find). A class has heads, the known types: none
 * means open, one means known, two or more means broken. A head is a name and the classes inside it:
 *
 *   s32 .. bool, void, print       no classes
 *   option                         one
 *   fn:same                        the function `same` as a value, generic
 *   in:fact                        `fact` seen from inside its own group: one fixed set of types,
 *                                  the classes of the group's binding
 *   lambda:main#7                  what it copies, the type names it uses, and the binding of the
 *                                  group if its body mentions a function of it
 *
 * A class also holds the exact numbers that stand in it, and may be `dead`: an error was already
 * reported for it, so nothing more is said about it. `told` says that its type was already refused.
 *
 * Questions
 * =========
 * An operator, a call or a conversion is a question about classes. `run` works in rounds. It applies
 * all joins, then asks every open question about one frozen state, then applies all answers
 * together. Refusals wait until nothing else can be answered, so that an error speaks of finished
 * types. When nothing moves, three things follow, each only if the one before changed nothing:
 * operators whose operands are still open make one class of them and the result, because `+ - * / %`
 * take and give one type; equal questions are merged; numbers that nothing else can decide get
 * `int` or `float`, all together. Numbers that wait for something are left out, but if nothing can
 * come from outside and nothing else moves, they get theirs too. Without the first two the needs of a function would double with
 * each level of calls.
 * So no order of lines, joins or functions can change the outcome. A seed shuffles every internal
 * order, which is how the tests check this.
 *
 * A question that cannot be answered waits in `watch` until one of its classes changes, so the work
 * grows with the length of a function and not with its square.
 *
 * Calls
 * =====
 * If a call has finished types and they alone decide the result, the result is looked up in
 * `World.outcome` and the body is not read again. If the use has a part in it, as in `${ 5 }`, or if
 * there is an error to show, the body is read here. A type may turn out to be wrong after it was used
 * for this, so a function with an error is solved again without the shortcut. A call inside a call of the same thing: `again`.
 *
 * Place of an error
 * =================
 * `At` is a node and the calls that lead to it from the body being solved, outermost first.
 *
 * language.md 11.4.
 */
import { fits, isFraction, isNumber, isWhole, showExact, type Exact } from './number.ts';
import { ALIAS, type Expr, type Lambda, type Local, type Stmt, type TypeText } from './syntax.ts';
import { exprText } from './print.ts';

export interface At { node: string; trail: string[] }
export interface Number_ { value: Exact; at: At }
/** `about`: the classes it speaks of. If one of them turns out broken, only that is reported. */
export interface Problem { code: string; text: string; at: At; causes: At[]; about?: number[] }

export interface Type { head: string; of: Type[]; key: string }

export interface Question {
  k: 'arith' | 'compare' | 'whole' | 'plain' | 'convert' | 'print' | 'value' | 'call' | 'header';
  op: string; c: number[]; at: At; depth: number; frame: Frame | null; own?: string;
  /** `arith` and `compare`: the operands are one class, and only its type is waited for. */
  tied?: boolean;
  /** The operands that are numbers, as they are written. For people. */
  texts?: (string | undefined)[];
  /** Waits for its turn in the next round. */
  due?: boolean;
  /** A call that leads to itself and waits for the types of its values. */
  back?: boolean;
}
/** What an answer changes. A refusal waits until no other question can be answered. */
type Answer = (() => void) & { refusal?: boolean };
/** `all`: the types of a function's whole group. */
export interface Frame { head: string; c: number[]; result: number; up: Frame | null; all?: number[] }

/** `alone` marks a type that a number got because nothing else decided it. */
interface Head { of: number[]; from: Map<string, At>; alone: boolean }

export interface Slot { fn: string; name: string; kind: 'param' | 'type' | 'result' }

/** What callers know about a function: its types as a small graph, and its open questions. */
export interface Summary {
  slots: Slot[]; start: number; params: number; types: number;
  nodes: { head: string | null; of: number[]; numbers: Number_[]; dead: boolean }[];
  binding: number[]; questions: Question[];
}

export interface Group { names: string[]; slots: Slot[] }

/** What the solver has to know about the rest of the program. */
export interface World {
  summary(fn: string): Summary;
  lambda(id: string): Lambda;
  group(fn: string): Group;
  /** The result of calling `f` with finished types, if these alone decide it. `bad`: the call has errors. */
  outcome(f: Type, args: Type[]): Outcome | 'open' | 'bad';
}
/** `c`: the types of a `CallFact`. */
export interface Outcome { result: Type; c: Type[] }

export interface Env {
  locals: Map<Local, number>; pins: number[]; types: Map<string, number>;
  mono: { names: string[]; c: number[] } | null;
  trail: string[]; depth: number; frame: Frame | null; own: boolean;
}

export interface CallFact { head: string; c: number[]; result: number; args: number[] }

export const DEPTH = 64;
export const LOOKS = 100_000;
export const CLASSES = 200_000;
/** So many places are kept for each value that stands in a class; copies of copies would double them. */
const PLACES = 4;

/** The exact numbers of a class: value, then place. */
type Numbers = Map<string, Map<string, Number_>>;
const valueKey = (x: Exact): string => `${x.n}/${x.d}${x.point}`;

/** Puts the smaller map into the larger one, so that a long chain of joins stays cheap. */
function together<T>(a: Map<string, T>, b: Map<string, T>, both: (x: T, y: T) => T): Map<string, T> {
  const [few, many] = a.size < b.size ? [a, b] : [b, a];
  for (const [k, x] of few) {
    const y = many.get(k);
    many.set(k, y === undefined ? x : both(x, y));
  }
  return many;
}
function fewest(all: Map<string, Number_>): Map<string, Number_> {
  return all.size <= PLACES ? all : new Map([...all].sort((a, b) => compareAt(a[1].at, b[1].at)).slice(0, PLACES));
}

function hash(text: string, seed: number): string {
  let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
  }
  a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909);
  b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909);
  return (b >>> 0).toString(36) + (a >>> 0).toString(36);
}

/** Names a type. Lambdas that copy lambdas can hold the same type many times, so long names are hashed. */
export function typeKey(head: string, of: Type[]): string {
  const key = of.length ? `${head}<${of.map(t => t.key).join(',')}>` : head;
  return key.length < 300 ? key : `${head}<${hash(key, 1)}.${hash(key, 2)}>`;
}
export const makeType = (head: string, of: Type[] = []): Type => ({ head, of, key: typeKey(head, of) });
export const OPEN = makeType('_');

export const atKey = (a: At): string => [...a.trail, a.node].join('>');

export function compareNodes(a: string, b: string): number {
  const [f, n] = a.split('#'), [g, m] = b.split('#');
  return f < g ? -1 : f > g ? 1 : Number(n) - Number(m);
}

export function compareAt(a: At, b: At): number {
  if (a.trail.length !== b.trail.length) return a.trail.length - b.trail.length;
  for (let i = 0; i < a.trail.length; i++) {
    const c = compareNodes(a.trail[i], b.trail[i]);
    if (c) return c;
  }
  return compareNodes(a.node, b.node);
}

/** By place; several questions of one place by their kind. */
export function compareQuestions(a: Question, b: Question): number {
  const x = `${a.k} ${a.op}`, y = `${b.k} ${b.op}`;
  return compareAt(a.at, b.at) || (x < y ? -1 : x > y ? 1 : 0);
}

export function typeName(head: string, of: string[] = []): string {
  if (head === 's32') return 'int';
  if (head === 'f32') return 'float';
  if (head === 'option') return `option<${of[0] ?? '?'}>`;
  if (head.startsWith('lambda:')) return 'lambda';
  if (/^(fn|in):/.test(head)) return `fn ${head.slice(3)}`;
  return head;
}

export class Random {
  s: number;
  constructor(seed: number) { this.s = seed | 0; }
  next(): number {
    this.s = this.s + 0x6D2B79F5 | 0;
    let t = Math.imul(this.s ^ this.s >>> 15, 1 | this.s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
  int(n: number): number { return Math.floor(this.next() * n); }
  shuffle<T>(a: T[]): T[] {
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
}

export class Solver {
  world: World; random?: Random;
  parent: number[] = []; heads: Map<string, Head>[] = []; numbers: Numbers[] = []; dead: boolean[] = []; told: boolean[] = [];
  joins: [number, number][] = []; open = new Set<Question>(); problems: Problem[] = [];
  due: Question[] = []; watch = new Map<number, Set<Question>>(); refused = new Set<Question>();
  places: { id: string; c: number; name?: string }[] = []; calls = new Map<string, CallFact>(); looks = 0; over = false;
  /** Set in a solver that only looks for an `Outcome`: it gives up at the first error. */
  probe = false;
  /** The type names `<T>` of the functions being read. Inside its function such a type stays any type. */
  names: { fn: string; name: string; c: number }[] = [];
  limit = LOOKS;
  /** Set to read every body in place and use no `Outcome`. `careful` in check.ts says when. */
  slow = false;
  /** Results that came from an `Outcome`, with the classes they follow from. */
  derived: [number[], number][] = [];
  finished = new Map<number, Type>(); taken = new Map<string, number>();

  constructor(world: World, random?: Random) {
    this.world = world;
    this.random = random;
  }

  // Classes

  fresh(): number {
    this.heads.push(new Map());
    this.numbers.push(new Map());
    this.dead.push(false);
    this.told.push(false);
    return this.parent.push(this.parent.length) - 1;
  }
  root(c: number): number {
    while (this.parent[c] !== c) c = this.parent[c] = this.parent[this.parent[c]];
    return c;
  }
  known(head: string, of: number[] = [], at?: At): number {
    const c = this.fresh();
    this.heads[c].set(head, { of, from: new Map(at ? [[atKey(at), at]] : []), alone: false });
    return c;
  }
  exact(value: Exact, at: At): number {
    const c = this.fresh();
    this.hold(c, { value, at });
    return c;
  }
  hold(c: number, n: Number_): void {
    const v = valueKey(n.value), old = this.numbers[c].get(v) ?? new Map<string, Number_>();
    this.numbers[c].set(v, fewest(old.set(atKey(n.at), n)));
  }
  exacts(r: number): Number_[] { return [...this.numbers[r].values()].flatMap(m => [...m.values()]); }
  join(a: number, b: number): void { this.joins.push([a, b]); }
  poison(c: number): void {
    this.dead[this.root(c)] = true;
    this.touch(this.root(c));
  }
  /** After an error: what is open in `c` gets no error of its own. */
  quiet(c: number): void { this.vars(c).forEach(v => this.poison(v)); }
  /** All that an answer can see of a class. */
  state(r: number): string {
    const h = this.heads[r];
    return h.size > 1 ? 'broken' : h.size ? h.keys().next().value! : this.numbers[r].size ? 'number' : this.dead[r] ? 'dead' : this.named(r) ? 'named' : 'open';
  }
  /** The class changed, so every question that waits for it is looked at again. */
  touch(r: number): void {
    this.watch.get(r)?.forEach(q => this.next(q));
    this.watch.delete(r);
  }
  next(q: Question): void {
    if (!q.due && this.open.has(q)) this.due.push(q);
    q.due = true;
  }
  add(q: Question): void {
    this.open.add(q);
    this.next(q);
  }
  /**
   * `q` could not be answered. An answer depends on the `state` of the classes in `q.c`; only a call that `again` lets
   * wait looks deeper, so it is asked in every round.
   */
  waits(q: Question): void {
    if (q.k === 'call' && this.head(q.c[0]) !== null) return this.next(q);
    for (const c of q.c) {
      const r = this.root(c), all = this.watch.get(r);
      if (all) all.add(q);
      else this.watch.set(r, new Set([q]));
    }
  }
  apply(): void {
    while (this.joins.length) {
      if (this.random) this.random.shuffle(this.joins);
      const pair = this.joins.pop()!;
      let [a, b] = [this.root(pair[0]), this.root(pair[1])];
      if (a === b) continue;
      if (this.random && this.random.int(2)) [a, b] = [b, a];
      const before = [this.state(a), this.state(b)];
      this.parent[b] = a;
      this.dead[a] ||= this.dead[b];
      this.told[a] ||= this.told[b];
      this.numbers[a] = together(this.numbers[a], this.numbers[b], (x, y) => fewest(together(x, y, x => x)));
      for (const [h, x] of this.heads[b]) {
        const y = this.heads[a].get(h);
        if (!y) this.heads[a].set(h, x);
        else {
          y.from = together(x.from, y.from, at => at);
          y.alone &&= x.alone;
          x.of.forEach((c, i) => this.join(c, y.of[i]));
        }
      }
      const now = this.state(a);
      [a, b].forEach((c, i) => { if (before[i] !== now) this.touch(c); });
      const [x, y] = [a, b].map(c => this.watch.get(c) ?? new Set<Question>()), [few, many] = x.size < y.size ? [x, y] : [y, x];
      few.forEach(q => many.add(q));
      this.watch.delete(b);
      this.watch.set(a, many);
    }
  }

  // Questions about classes

  head(c: number): string | null {
    const h = this.heads[this.root(c)];
    return h.size === 1 ? h.keys().next().value! : null;
  }
  inside(c: number): number[] { return this.heads[this.root(c)].values().next().value?.of ?? []; }
  hasNumber(c: number): boolean { return this.numbers[this.root(c)].size > 0; }
  settled(c: number): boolean { return this.head(c) !== null || this.hasNumber(c); }
  lost(c: number): boolean {
    const r = this.root(c);
    return this.heads[r].size > 1 || this.dead[r] && !this.heads[r].size && !this.numbers[r].size;
  }
  /** Classes inside a head that a person can see, without the binding of a group. */
  visible(head: string, of: number[]): number[] {
    if (head.startsWith('in:')) return [];
    if (!head.startsWith('lambda:')) return of;
    const l = this.world.lambda(head.slice(7));
    return of.slice(0, l.copies.length + l.types.length);
  }
  vars(c: number, all = true, out = new Set<number>(), seen = new Set<number>()): Set<number> {
    c = this.root(c);
    if (seen.has(c)) return out;
    seen.add(c);
    if (!this.heads[c].size) out.add(c);
    const heads = [...this.heads[c]];
    if (heads.length > 1) heads.sort((a, b) => a[0] < b[0] ? -1 : 1);
    for (const [h, x] of heads) for (const i of all ? x.of : this.visible(h, x.of)) this.vars(i, all, out, seen);
    return out;
  }
  same(a: number, b: number, seen = new Set<string>()): boolean {
    [a, b] = [this.root(a), this.root(b)];
    const k = `${a},${b}`;
    if (a === b || seen.has(k)) return true;
    seen.add(k);
    const h = this.head(a);
    if (h === null || h !== this.head(b)) return false;
    const [x, y] = [this.inside(a), this.inside(b)];
    return x.every((c, i) => this.same(c, y[i], seen));
  }
  /** The finished type of a class. Asked only after `run`. */
  type(c: number): Type {
    const r = this.root(c), h = this.head(r), old = this.finished.get(r);
    if (old) return old;
    this.finished.set(r, OPEN);
    const t = h === null ? OPEN : makeType(h, this.inside(r).map(i => this.type(i)));
    this.finished.set(r, t);
    return t;
  }
  /** The type of a class if it is finished, asked before the end of `run`. A type that contains itself is not. */
  frozen(c: number, above: number[] = []): Type | null {
    const r = this.root(c), h = this.head(r);
    if (h === null || above.includes(r)) return null;
    const of = this.inside(r).map(i => this.frozen(i, [...above, r]));
    return of.includes(null) ? null : makeType(h, of as Type[]);
  }
  from(c: number): At[] {
    return [...this.heads[this.root(c)].values()].flatMap(h => [...h.from.values()]).sort(compareAt);
  }
  show(c: number, names?: Map<number, string>, seen: number[] = []): string {
    const r = this.root(c), h = this.head(r);
    if (names?.has(r)) return names.get(r)!;
    if (seen.includes(r)) return '..';
    if (h) return typeName(h, h === 'option' ? this.inside(r).map(i => this.show(i, names, [...seen, r])) : []);
    const n = [...new Set(this.exacts(r).map(n => showExact(n.value)))].sort();
    return n.length ? n.join(', ') : '?';
  }

  // Building classes from finished types and written ones

  given(t: Type, node: string, open: number[] = []): number {
    if (t.head !== '_') {
      const key = `${t.key} ${node}`, old = this.taken.get(key), before = open.length;
      if (old !== undefined) return old;
      const c = this.known(t.head, t.of.map(x => this.given(x, node, open)), { node, trail: [] });
      if (t.of.length && open.length === before) this.taken.set(key, c);
      return c;
    }
    const c = this.fresh();
    open.push(c);
    return c;
  }
  written(t: TypeText, env: Env, at: At): number {
    if (t.of) return this.known('option', [this.plain(this.written(t.of, env, at), at, env)], at);
    const c = env.types.get(t.name);
    if (c !== undefined) return c;
    if (/^[A-Z]/.test(t.name)) return this.lostClass();
    return this.known(ALIAS[t.name] ?? t.name, [], at);
  }
  lostClass(): number {
    const c = this.fresh();
    this.dead[c] = true;
    return c;
  }
  plain(c: number, at: At, env: Env): number {
    const h = this.head(c);
    if (!h || !(isNumber(h) || h === 'bool')) this.ask('plain', '', [c], at, env);
    return c;
  }
  problem(code: string, text: string, at: At, causes: At[] = [], about?: number[]): void { this.problems.push({ code, text, at, causes, about }); }

  // From text to joins and questions

  ask(k: Question['k'], op: string, c: number[], at: At, env: { depth: number; frame: Frame | null }, own?: string, texts?: (string | undefined)[]): void {
    this.add({ k, op, c, at, depth: env.depth, frame: env.frame, own, texts });
  }
  expr(e: Expr, env: Env, value = true): number {
    const c = this.build(e, env, value);
    if (env.own) this.places.push({ id: e.id, c });
    return c;
  }
  bool(e: Expr, env: Env, at: At): void { this.join(this.expr(e, env), this.known('bool', [], at)); }
  build(e: Expr, env: Env, value: boolean): number {
    const at = { node: e.id, trail: env.trail };
    if (e.exact) return this.exact(e.exact, at);
    switch (e.k) {
      case 'number': return this.lostClass();
      case 'bool': return this.known('bool', [], at);
      case 'name': {
        if (e.local) return env.locals.get(e.local) ?? this.lostClass();
        if (!e.fn) return this.lostClass();
        if (e.fn === 'print') return this.known('print', [], at);
        return env.mono?.names.includes(e.fn) ? this.known('in:' + e.fn, env.mono.c, at) : this.known('fn:' + e.fn, [], at);
      }
      case 'pin': return env.pins[e.n] ?? this.lostClass();
      case 'paren': return this.expr(e.a, env, value);
      case 'neg': {
        const r = this.fresh();
        this.ask('arith', '-x', [this.expr(e.a, env), r], at, env);
        return r;
      }
      case 'not': this.bool(e.a, env, at); return this.known('bool', [], at);
      case 'some': return this.known('option', [this.plain(this.expr(e.a, env), at, env)], at);
      case 'none': return this.known('option', [this.plain(this.fresh(), at, env)], at);
      case 'binary': {
        if (e.op === '&&' || e.op === '||') {
          this.bool(e.a, env, at);
          this.bool(e.b, env, at);
          return this.known('bool', [], at);
        }
        const a = this.expr(e.a, env), b = this.expr(e.b, env);
        if ('+-*/%'.includes(e.op)) {
          const r = this.fresh();
          this.ask('arith', e.op, [a, b, r], at, env, undefined, [e.a, e.b].map(x => x.exact && exprText(x)));
          return r;
        }
        this.ask('compare', e.op, [a, b], at, env, undefined, [e.a, e.b].map(x => x.exact && exprText(x)));
        return this.known('bool', [], at);
      }
      case 'choice': {
        this.bool(e.c, env, at);
        const a = this.expr(e.a, env), b = this.expr(e.b, env);
        this.join(a, b);
        return a;
      }
      case 'to': {
        const to = this.written(e.type, env, at), from = this.expr(e.a, env);
        if (e.a.exact) this.join(from, to);
        else this.ask('convert', '', [from, to], at, env);
        return to;
      }
      case 'call': {
        const f = this.expr(e.f, env), args = e.args.map(a => this.expr(a, env)), r = this.fresh();
        this.ask('call', '', [f, ...args, r], at, env, env.own ? e.id : undefined);
        if (value) this.ask('value', exprText(e.f), [r], at, env);
        return r;
      }
      case 'lambda': {
        const c = e.copies.map(l => env.locals.get(l) ?? this.lostClass());
        c.push(...e.types.map(t => env.types.get(t) ?? this.lostClass()));
        if (env.mono?.names.some(n => e.calls.has(n))) c.push(...env.mono.c);
        return this.known('lambda:' + e.id, c, at);
      }
    }
  }
  body(b: Stmt[], env: Env, result: number): void {
    for (const s of b) this.stmt(s, env, result);
  }
  place(id: string, c: number, env: Env, name: string): void { if (env.own) this.places.push({ id, c, name }); }
  stmt(s: Stmt, env: Env, result: number): void {
    const at = { node: s.id, trail: env.trail };
    switch (s.k) {
      case 'let': case 'var': {
        if (s.local?.kind === 'number') return;
        const c = s.type ? this.written(s.type, env, at) : this.fresh();
        this.place(s.id, c, env, s.name);
        if (s.local) env.locals.set(s.local, c);
        this.join(c, this.expr(s.e, env));
        return;
      }
      case 'set': {
        const c = s.local ? env.locals.get(s.local) ?? this.lostClass() : this.lostClass(), v = this.expr(s.e, env);
        if (s.op === '=') return this.join(c, v);
        const r = this.fresh();
        this.ask('arith', s.op[0], [c, v, r], at, env, undefined, [undefined, s.e.exact && exprText(s.e)]);
        return this.join(c, r);
      }
      case 'do': this.expr(s.e, env, false); return;
      case 'return': this.join(result, s.e ? this.expr(s.e, env) : this.known('void', [], at)); return;
      case 'if':
        for (const a of s.arms) {
          this.bool(a.e, env, at);
          this.body(a.body, env, result);
        }
        if (s.other) this.body(s.other.body, env, result);
        return;
      case 'while': this.bool(s.e, env, at); return this.body(s.body, env, result);
      case 'for': {
        const c = this.fresh();
        this.place(s.id, c, env, s.name);
        if (s.local) env.locals.set(s.local, c);
        this.join(c, this.expr(s.a, env));
        this.join(c, this.expr(s.b, env));
        this.ask('whole', '..', [c], at, env);
        return this.body(s.body, env, result);
      }
    }
  }

  /** Why `a` and `b` cannot become one type: one is a type name, the other a real type or another name of the function. */
  rigid(a: number, b: number): string | null {
    const [x, y] = [a, b].map(c => this.root(c)), of = (c: number) => this.names.filter(n => this.root(n.c) === c);
    if (x === y || !this.names.length) return null;
    const [n, m] = [of(x), of(y)];
    const name = n[0] && this.head(y) !== null ? n[0].name : m[0] && this.head(x) !== null ? m[0].name
      : n.find(p => m.some(q => q.fn === p.fn))?.name;
    return name ? `${name} stands for any type; convert the other side to it, or write a real type for ${name}` : null;
  }
  named(c: number): boolean { return this.names.some(n => this.root(n.c) === this.root(c)); }
  label(c: number): string { return this.names.find(n => this.root(n.c) === this.root(c))?.name ?? this.show(c); }
  refuse(q: Question, code: string, text: string, causes: number[]): void {
    this.problem(code, text, q.at, causes.flatMap(x => this.from(x)), q.c);
    for (const x of q.c) {
      this.quiet(x);
      this.told[this.root(x)] = true;
    }
  }

  // Answers. `answer` reads the frozen state only; what it returns changes it.

  answer(q: Question): Answer | null {
    const { c } = q, last = c[c.length - 1];
    const refuse = (code: string, text: string, causes: number[]): Answer => Object.assign(() => this.refuse(q, code, text, causes), { refusal: true });
    const rigid = (a: number, b: number) => {
      const why = this.rigid(a, b);
      return why === null ? null : refuse('two-types', `${this.label(a)} ${q.op} ${this.label(b)}: ${why}`, [a, b]);
    };
    const done = () => { };
    const drop = () => c.forEach(x => this.quiet(x));
    const h = this.head(c[0]);
    switch (q.k) {
      case 'header': return null;
      case 'arith': {
        const ops = c.slice(0, -1), heads = ops.map(o => this.head(o));
        if (ops.some(o => this.lost(o))) return drop;
        const bad = heads.findIndex(t => t !== null && !(q.op === '%' ? isWhole(t) : isNumber(t)));
        if (bad >= 0) return refuse('not-possible', `${this.show(ops[bad])} has no ${q.op[0]}`, [ops[bad]]);
        if (q.tied) return heads[0] === null ? null : done;
        if (!ops.every(o => this.settled(o) || this.named(o))) return null;
        if (heads[1] && heads[0] && heads[0] !== heads[1]) return refuse('two-types', this.apart(ops[0], ops[1], q.op), ops);
        const fixed = ops.length > 1 && rigid(ops[0], ops[1]);
        if (fixed) return fixed;
        return () => {
          ops.forEach(o => this.join(o, last));
          if (heads.every(t => t === null)) this.add({ ...q, due: false, tied: true });
        };
      }
      case 'compare': {
        const heads = c.map(o => this.head(o)), equal = q.op === '==' || q.op === '!=';
        if (c.some(o => this.lost(o))) return drop;
        const bad = heads.findIndex(t => t !== null && !(isNumber(t) || equal && (t === 'bool' || t === 'option')));
        if (bad >= 0) return refuse('not-possible', `${this.show(c[bad])} has no ${q.op}`, [c[bad]]);
        if (q.tied) return heads[0] === null ? null : done;
        if (!c.every(o => this.settled(o))) return null;
        const inner = c.map((o, i) => heads[i] === 'option' ? this.inside(o)[0] : o);
        if (heads.every(t => t === 'option')) return () => this.join(inner[0], inner[1]);
        const [x, y] = inner.map(o => this.head(o));
        if (x && y && x !== y) return refuse('two-types', this.apart(c[0], c[1], q.op), c);
        const fixed = rigid(inner[0], inner[1]);
        if (fixed) return fixed;
        return () => {
          this.join(inner[0], inner[1]);
          if (heads.every(t => t === null)) this.add({ ...q, due: false, tied: true });
        };
      }
      case 'whole':
        if (this.lost(c[0])) return drop;
        if (h === null) return null;
        return isWhole(h) ? done : refuse('not-possible', `${this.show(c[0])} is not a whole number type`, c);
      case 'plain':
        if (this.lost(c[0])) return drop;
        if (this.hasNumber(c[0])) return done;
        if (h === null) return null;
        return isNumber(h) || h === 'bool' ? done : refuse('not-possible', `an option cannot hold ${this.show(c[0])}`, c);
      case 'convert': {
        if (c.some(o => this.lost(o))) return drop;
        const bad = c.findIndex(o => this.head(o) !== null && !isNumber(this.head(o)!));
        if (bad >= 0) return refuse('not-possible', bad ? `nothing converts to ${this.show(c[1])}` : `${this.show(c[0])} does not convert`, [c[bad]]);
        return c.every(o => this.head(o) !== null) ? done : null;
      }
      case 'print':
        if (this.lost(c[0])) return drop;
        if (h === null) return null;
        return isNumber(h) || h === 'bool' ? done : refuse('not-possible', `print does not take ${this.show(c[0])}`, c);
      case 'value':
        if (this.lost(c[0])) return drop;
        if (this.hasNumber(c[0])) return done;
        if (h === null) return null;
        return h === 'void' ? refuse('not-possible', `${q.op} gives no value`, []) : done;
      case 'call': return this.lost(c[0]) ? drop : this.call(q, h, refuse);
    }
  }
  apart(a: number, b: number, op: string): string { return `${this.show(a)} ${op} ${this.show(b)}: two types, and nothing converts silently`; }
  call(q: Question, h: string | null, refuse: (code: string, text: string, causes: number[]) => Answer): Answer | null {
    const f = q.c[0], args = q.c.slice(1, -1), r = q.c[q.c.length - 1];
    if (h === null) return this.hasNumber(f) ? refuse('not-possible', 'a number cannot be called', []) : null;
    const count = (n: number, name: string, hint = '') => args.length === n ? null
      : refuse('not-possible', `${name} takes ${n} value${n === 1 ? '' : 's'}, ${args.length} given${hint}`, []);
    const fact = (c: number[]) => { if (q.own) this.calls.set(q.own, { head: h, c, args, result: r }); };
    const below = { depth: q.depth + 1, frame: q.frame }, trail = [...q.at.trail, q.at.node];
    const short = () => {
      const types = this.slow || this.probe && !q.depth ? [null] : [f, ...args].map(x => this.frozen(x));
      if (types.includes(null)) return null;
      const known = this.world.outcome(types[0]!, types.slice(1) as Type[]);
      if (known === 'bad' && this.probe) this.over = true;
      return typeof known === 'string' ? null : () => {
        const result = this.given(known.result, q.at.node);
        this.derived.push([[f, ...args], result]);
        this.join(r, result);
        fact(known.c.map(t => this.given(t, q.at.node)));
      };
    };
    if (h === 'print') return count(1, 'print') ?? (() => {
      this.ask('print', '', [args[0]], q.at, below);
      this.join(r, this.known('void', [], q.at));
      fact([]);
    });
    if (h.startsWith('in:')) {
      const name = h.slice(3), g = this.world.group(name), start = g.slots.findIndex(s => s.fn === name), c = this.inside(f);
      const own = g.slots.filter(s => s.fn === name);
      return count(own.filter(s => s.kind === 'param').length, name) ?? (() => {
        args.forEach((a, i) => this.join(a, c[start + i]));
        this.join(r, c[start + own.length - 1]);
        fact(c);
      });
    }
    if (h.startsWith('fn:')) {
      const s = this.world.summary(h.slice(3));
      const wrong = count(s.params, h.slice(3));
      if (wrong) return wrong;
      const old = (s.questions.some(x => x.k === 'call') ? this.again(q, h, args) : null) ?? short() ?? this.deep(q, trail);
      if (old === 'wait') return this.back(q, args.map((_, i) => this.closed(s, s.binding[s.start + i])));
      if (old) return () => {
        old();
        if (q.own && !this.calls.has(q.own)) fact(this.outer(q, h));
      };
      const frame = { head: h, c: args, result: r, up: q.frame };
      return (() => {
        const n = s.nodes.map(() => this.fresh());
        s.nodes.forEach((x, i) => {
          if (x.head) this.heads[n[i]].set(x.head, { of: x.of.map(o => n[o]), from: new Map([[atKey(q.at), q.at]]), alone: false });
          this.dead[n[i]] = x.dead;
          const at = (a: At) => ({ node: a.node, trail: [...trail, ...a.trail] });
          for (const m of x.numbers) this.hold(n[i], { value: m.value, at: at(m.at) });
        });
        const c = s.binding.map(b => n[b]);
        args.forEach((a, i) => this.join(a, c[s.start + i]));
        this.join(r, c[s.start + s.params + s.types]);
        for (const x of s.questions) this.add({ ...x, due: false, back: false, c: x.c.map(o => n[o]), at: { node: x.at.node, trail: [...trail, ...x.at.trail] }, ...below, frame });
        fact(c);
      });
    }
    if (h.startsWith('lambda:')) {
      const l = this.world.lambda(h.slice(7));
      const c = [...this.inside(f), ...args];
      const wrong = count(l.pins, 'the lambda', !l.params && args.length > l.pins ? '. One that ignores a value has to name it: ${ x -> .. }' : '');
      if (wrong) return wrong;
      const old = this.again(q, h, c) ?? short() ?? this.deep(q, trail);
      if (old === 'wait') return this.back(q, (l.params ?? []).map(p => p.type && (p.type.of || !/^[A-Z]/.test(p.type.name)) ? this.frozen(this.written(p.type, { types: new Map() } as Env, q.at)) : null));
      if (old) return () => {
        old();
        if (q.own && !this.calls.has(q.own)) fact(this.inside(f));
      };
      return () => {
        const env = this.lambdaEnv(l, this.inside(f), args, trail, { ...below, frame: { head: h, c, result: r, up: q.frame } });
        this.join(r, this.expr(l.body, env, false));
        fact(this.inside(f));
      };
    }
    return refuse('not-possible', `${this.show(f)} cannot be called`, [f]);
  }
  /**
   * A call inside a call of the same thing. With the same types it has the same result and is not opened
   * again. Its types have to be known first, and it does not decide them itself: a number that nothing
   * else decides gets its default type. So a lambda has the same types inside whether it is read as a part
   * of its caller or alone, and one that calls itself is not opened again and again.
   */
  again(q: Question, head: string, c: number[]): (() => void) | 'wait' | null {
    let wait = false;
    for (let x = q.frame; x; x = x.up) {
      const y = x;
      if (y.head !== head) continue;
      if (y.c.every((o, i) => this.same(o, c[i]))) return () => {
        y.c.forEach((o, i) => this.join(o, c[i]));
        this.join(y.result, q.c[q.c.length - 1]);
      };
      wait ||= y.c.some((o, i) => !this.same(o, c[i]) && [o, c[i]].some(v => this.unsure(v)));
    }
    return wait ? 'wait' : null;
  }
  /** `again` lets `q` wait. The types that the header of the called function writes are known already. */
  back(q: Question, header: (Type | null)[]): (() => void) | null {
    if (q.back) return null;
    return () => {
      header.forEach((t, i) => { if (t) this.join(q.c[i + 1], this.given(t, q.at.node)); });
      this.add({ ...q, due: false, back: true });
    };
  }
  /** The type of a node of a summary, if no part of it is open. */
  closed(s: Summary, n: number, above: number[] = []): Type | null {
    const { head, of } = s.nodes[n];
    if (!head || above.includes(n)) return null;
    const types = of.map(o => this.closed(s, o, [...above, n]));
    return types.includes(null) ? null : makeType(head, types as Type[]);
  }
  /** The types of the instance that is being solved: a call of its own body that `again` found to be the same. */
  outer(q: Question, head: string): number[] {
    let x = q.frame!;
    while (x.head !== head || !x.c.every((o, i) => this.same(o, q.c[i + 1]))) x = x.up!;
    return x.all!;
  }
  /** Whether a type is still to be decided somewhere in `c`. */
  unsure(c: number): boolean { return [...this.vars(c)].some(v => !this.lost(v)); }
  deep(q: Question, trail: string[]): (() => void) | null {
    return q.depth < DEPTH ? null : () => {
      this.problem('endless', `more than ${DEPTH} calls inside each other while finding types`, { node: trail[0], trail: [] });
      this.poison(q.c[q.c.length - 1]);
    };
  }
  lambdaEnv(l: Lambda, inside: number[], pins: number[], trail: string[], x: { depth: number; frame: Frame | null; own?: boolean }): Env {
    const k = l.copies.length, t = k + l.types.length;
    const env: Env = {
      locals: new Map(l.copies.map((c, i) => [c, inside[i]])), pins, types: new Map(l.types.map((n, i) => [n, inside[k + i]])),
      mono: inside.length > t ? { names: this.world.group(l.owner).names, c: inside.slice(t) } : null,
      trail, depth: x.depth, frame: x.frame, own: !!x.own,
    };
    l.params?.forEach((p, i) => {
      if (p.type) this.join(pins[i], this.written(p.type, env, { node: p.id, trail }));
      if (p.local) env.locals.set(p.local, pins[i]);
      this.place(p.id, pins[i], env, p.name);
    });
    return env;
  }

  // Rounds

  operandsWait(q: Question): boolean {
    if (q.k === 'call') return !q.back;
    if (q.k !== 'arith' && q.k !== 'compare' || q.tied) return false;
    return (q.k === 'arith' ? q.c.slice(0, -1) : q.c).some(c => !this.settled(c));
  }
  /** Questions that must have the same answer become one. Returns whether anything changed. */
  merge(params: number[]): boolean {
    const uses = new Map<number, number>(), bound = new Set<number>();
    for (const p of params) this.vars(p).forEach(v => bound.add(v));
    for (const q of this.open) for (const c of q.c) {
      const r = this.root(c);
      uses.set(r, (uses.get(r) ?? 0) + 1);
      if (this.heads[r].size) this.vars(r).forEach(v => bound.add(v));
    }
    const key = (c: number): string => {
      const r = this.root(c), n = this.numbers[r];
      if (this.heads[r].size || !n.size || bound.has(r) || uses.get(r) !== 1) return String(r);
      return 'n' + [...n.keys()].sort().join();
    };
    const groups = new Map<string, Question[]>();
    for (const q of this.open) {
      const c = q.k === 'arith' ? q.c.slice(0, -1) : q.c;
      const k = `${q.k} ${q.op} ${q.k === 'call' && q.own ? q.own : ''} ${c.map(key).join()}`;
      groups.get(k)?.push(q) ?? groups.set(k, [q]);
    }
    if (groups.size === this.open.size) return false;
    for (const g of groups.values()) {
      const first = g.reduce((a, b) => compareAt(a.at, b.at) <= 0 ? a : b);
      for (const q of g) if (q !== first) {
        q.c.forEach((c, i) => this.join(c, first.c[i]));
        this.open.delete(q);
      }
    }
    return true;
  }
  take(): Question[] {
    const due = this.due;
    this.due = [];
    due.forEach(q => { q.due = false; });
    return due.filter(q => this.open.has(q));
  }
  /** Asks `due` about one frozen state and applies the answers together. Returns whether there were any, or null at a limit. */
  round(due: Question[]): boolean | null {
    this.looks += due.length;
    if (this.looks > this.limit || this.parent.length > CLASSES) {
      this.over = true;
      return null;
    }
    if (this.random) this.random.shuffle(due);
    const go: [Question, Answer][] = [];
    for (const q of due) {
      const a = this.answer(q);
      if (a && !a.refusal) {
        go.push([q, a]);
        continue;
      }
      if (a) this.refused.add(q);
      else this.refused.delete(q);
      this.waits(q);
    }
    for (const [q, a] of go) {
      this.open.delete(q);
      this.refused.delete(q);
      a();
    }
    return go.length > 0;
  }
  /** Nothing else can be answered: now the refusals, again from one frozen state. */
  refusals(): boolean {
    const go = [...this.refused].filter(q => this.open.has(q)).map(q => [q, this.answer(q)] as const);
    this.refused.clear();
    for (const [q, a] of go) {
      this.open.delete(q);
      a?.();
    }
    return go.length > 0;
  }
  run(params: number[]): void {
    for (; ;) {
      this.apply();
      const now = this.round(this.take());
      if (now === null) return;
      if (now || this.refused.size && this.refusals()) continue;
      const wait = [...this.open].filter(q => q.k === 'arith' && !q.tied);
      if (wait.length) {
        for (const q of wait) {
          const why = q.c.length > 2 && this.rigid(q.c[0], q.c[1]);
          if (why) {
            this.open.delete(q);
            this.refuse(q, 'two-types', `${this.label(q.c[0])} ${q.op} ${this.label(q.c[1])}: ${why}`, [q.c[0], q.c[1]]);
            continue;
          }
          q.c.forEach(c => this.join(c, q.c[0]));
          q.tied = true;
          this.next(q);
        }
        continue;
      }
      if (this.merge(params)) continue;
      const held = new Set<number>();
      for (const p of params) this.vars(p).forEach(v => held.add(v));
      for (const q of this.open) if (this.operandsWait(q)) for (const c of q.c) this.vars(c).forEach(v => held.add(v));
      const all = this.parent.map((_, c) => c).filter(c => this.parent[c] === c && !this.heads[c].size && this.numbers[c].size);
      let free = all.filter(c => !held.has(c));
      if (!free.length && !params.some(p => this.vars(p).size)) free = all;
      if (!free.length) return;
      for (const c of free) {
        const fraction = this.exacts(c).some(n => n.value.point || n.value.d !== 1n);
        this.touch(c);
        this.heads[c].set(fraction ? 'f32' : 's32', { of: [], from: new Map(this.exacts(c).map(n => [atKey(n.at), n.at])), alone: true });
      }
    }
  }

  // The end: what is wrong, and what is open

  circles(): void {
    const roots = this.parent.map((_, c) => c).filter(c => this.parent[c] === c);
    const below = (c: number) => [...this.heads[c].values()].flatMap(h => h.of.map(o => this.root(o)));
    const reach = (c: number) => {
      const seen = new Set<number>(), todo = below(c);
      while (todo.length) {
        const x = todo.pop()!;
        if (!seen.has(x)) {
          seen.add(x);
          todo.push(...below(x));
        }
      }
      return seen;
    };
    const near = new Map(roots.filter(c => this.heads[c].size && below(c).length).map(c => [c, reach(c)]));
    const inCircle = [...near].filter(([c, r]) => r.has(c)).map(([c]) => c);
    const done = new Set<number>();
    for (const c of inCircle) {
      if (done.has(c)) continue;
      const circle = inCircle.filter(d => near.get(c)!.has(d) && near.get(d)!.has(c));
      circle.forEach(d => done.add(d));
      if (circle.some(d => this.heads[d].size > 1)) continue;
      const from = circle.flatMap(d => this.from(d)).sort(compareAt);
      this.problem('endless', 'a type would contain itself', from[0], from);
      for (const d of circle) {
        this.heads[d].clear();
        this.dead[d] = true;
      }
    }
  }
  verdict(): void {
    this.circles();
    const broken = (c: number) => this.heads[this.root(c)].size > 1, after = new Set<number>();
    for (let size = -1; size !== after.size;) {
      size = after.size;
      for (const [from, c] of this.derived) if (from.some(x => broken(x) || after.has(this.root(x)))) after.add(this.root(c));
    }
    this.problems = this.problems.filter(p => !p.about?.some(c => broken(c) || after.has(this.root(c))));
    this.parent.forEach((p, c) => {
      if (p !== c || after.has(c) && !this.derived.some(([from]) => from.some(x => this.root(x) === c && broken(x)))) return;
      const heads = [...this.heads[c]];
      if (heads.length > 1) {
        const from = this.from(c), names = heads.map(([h, x]) => typeName(h, h === 'option' ? [this.show(x.of[0])] : [])).sort();
        this.problem('two-types', `${names.join(' and ')} for one value`, from[0], from);
      } else if (heads.length) {
        if (this.told[c] && !isNumber(heads[0][0]) || heads[0][1].alone && this.dead[c]) return;
        for (const n of this.exacts(c)) if (!fits(n.value, heads[0][0]))
          this.problem('no-fit', `${showExact(n.value)} does not fit in ${this.show(c)}${heads[0][1].alone ? '; write a type' : ''}`, n.at, heads[0][1].alone ? [] : this.from(c));
      }
    });
  }
  /** A type name that became a real type, or that became one with another name of its function. */
  fixed(place: (fn: string) => string): void {
    this.names.forEach(({ fn, name, c }, i) => {
      const from = this.from(c), at = { node: place(fn), trail: [] }, r = this.root(c);
      if (this.head(c) !== null) return this.problem('two-types', `${name} stands for any type, but here it is ${this.show(c)}`, from[0] ?? at, from);
      const other = this.names.slice(0, i).find(n => n.fn === fn && this.root(n.c) === r);
      if (other && !this.dead[r]) this.problem('two-types', `${other.name} and ${name} stand for any two types, but here they are one`, at);
    });
  }
  /**
   * Reports what no use can ever decide. `params` are the classes that a use decides. A question passes
   * that on only if a part of it comes from there: a call may also wait for its own result, for ever.
   */
  undecided(params: number[]): void {
    const S = new Set<number>();
    for (const p of params) this.vars(p).forEach(v => S.add(v));
    if (S.size) this.parent.forEach((p, c) => { if (p === c && !this.heads[c].size && this.numbers[c].size) S.add(c); });
    for (let moved = true; moved;) {
      moved = false;
      for (const q of this.open) {
        if (q.k !== 'arith' && q.k !== 'compare' && q.k !== 'call') continue;
        const ops = q.k === 'arith' ? q.c.slice(0, -1) : q.k === 'call' ? [q.c[0]] : q.c;
        if (!ops.every(o => this.settled(o) || S.has(this.root(o)))) continue;
        if (!q.c.some(c => [...this.vars(c)].some(v => S.has(v)))) continue;
        for (const c of q.c) this.vars(c).forEach(v => {
          moved ||= !S.has(v);
          S.add(v);
        });
      }
    }
    const missing = (c: number) => [...this.vars(c, false)].filter(v => !S.has(v) && !this.dead[v]);
    const said = new Set<number>();
    const say = (v: number[], what: string, at: At) => {
      if (!v.length || v.some(x => said.has(x))) return;
      v.forEach(x => said.add(x));
      this.problem('undecided', `nothing decides ${what}`, at);
    };
    for (const p of this.places.sort((a, b) => compareNodes(a.id, b.id))) say(missing(p.c), p.name ? `the type of ${p.name}` : 'the type of this value', { node: p.id, trail: [] });
    for (const [id, f] of [...this.calls].sort((a, b) => compareNodes(a[0], b[0]))) {
      if (!f.head.startsWith('fn:')) continue;
      const s = this.world.summary(f.head.slice(3));
      for (let i = 0; i < s.params + s.types; i++) say(missing(f.c[s.start + i]), `${s.slots[s.start + i].name} of ${f.head.slice(3)}`, { node: id, trail: [] });
    }
    for (const q of [...this.open].sort(compareQuestions)) if (q.k !== 'header') {
      const v = q.c.flatMap(c => missing(c));
      say([...new Set(v)], 'the types here', q.at);
    }
  }
}

export { isFraction };
