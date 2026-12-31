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
 * together. When nothing moves, five things follow, each only if the ones before changed nothing:
 *
 *   1. calls whose types are not finished are looked up with their open parts
 *   2. refusals, so that an error speaks of finished types
 *   3. operators whose operands are still open make one class of them, because `+ - * / %` take and
 *      give one type, and `< <= > >=` take one
 *   4. equal questions are merged. Without 3 and 4 the needs of a function would double with each level of calls
 *   5. numbers that nothing else can decide get `int`, or `float` if one has a point or `/` divides them, all together. Numbers that wait for
 *      something are left out, but if nothing can come from outside, they get theirs too
 *
 * So no order of lines, joins or functions can change the outcome. A seed shuffles every internal
 * order, which is how the tests check this.
 *
 * A question that cannot be answered waits in `watch` until one of its classes changes, so the work
 * grows with the length of a function and not with its square.
 *
 * Calls
 * =====
 * `enter` has the rule. A call is solved by itself, once for each set of types, in check.ts, `find`. The solver pauses
 * with the calls that it `wanted`, and gets an `Outcome` that says what a use may still decide. The body is read here only
 * if that is not enough, or to show an error where it stands. A type may turn out to be wrong after it was used
 * for this, so a function with an error is solved again without the shortcut (`slow`).
 *
 * Place of an error
 * =================
 * `At` is a node and the calls that lead to it from the body being solved, outermost first.
 *
 * language.md 11.4.
 */
import { ARITH, fits, isFraction, isNumber, isWhole, showExact, type Exact } from './number.ts';
import { ALIAS, type Expr, type Lambda, type Local, type Stmt, type TypeText } from './syntax.ts';
import { exprText } from './print.ts';

export interface At { node: string; trail: string[] }
export interface Number_ { value: Exact; at: At }
/** `meets`: where two types come together, if the place is another one. `about`: the classes it speaks of. If one of them turns out broken, only that is reported. */
export interface Problem { code: string; text: string; at: At; causes: At[]; about?: number[]; meets?: At }

/** `height`: how many types stand inside each other. `shape`: which functions stand in it; what is no function is a dot. */
export interface Type { head: string; of: Type[]; key: string; height: number; shape: string }

export interface Question {
  k: 'arith' | 'compare' | 'whole' | 'plain' | 'convert' | 'print' | 'value' | 'call' | 'header';
  op: string; c: number[]; at: At; frame: Frame | null; own?: string;
  /** `arith` and `compare`: the operands are one class, and only its type is waited for. */
  tied?: boolean;
  /** The operands that are numbers, as they are written. For people. */
  written?: (Expr | undefined)[];
  /** Waits for its turn in the next round. */
  due?: boolean;
  /** Recursion that waits for the types of its values. */
  back?: boolean;
}
/**
 * What an answer changes. A refusal waits until no other question can be answered. So does a `late` one, before the
 * refusals: a call that would be read here now, but may be looked up when its types are finished. Of several answers
 * that are to be `first`, the one at the first place is applied first: it reads the body, and the others share it.
 */
type Answer = (() => void) & { refusal?: boolean; late?: boolean; first?: boolean };
/**
 * The body in which a question stands. `c`: the values and copies of its call; `all`: the classes of a `CallFact`.
 * `depth`: how many stand around it. `key`: its call, when its types are finished.
 */
export interface Frame { head: string; c: number[]; result: number; up: Frame | null; all?: number[]; depth?: number; ring?: Ring; key?: string }
/** The calls of one ring that are read together here, by their keys. */
type Ring = Map<string, Frame>;

/** `alone` marks a type that a number got because nothing else decided it. */
interface Head { of: number[]; from: Map<string, At>; alone: boolean }

export interface Slot { fn: string; name: string; kind: 'param' | 'type' | 'result' }

/** Types as a small graph, and the questions about them that are still open. `binding`: the nodes that a reader starts from. */
export interface Graph {
  nodes: { head: string | null; of: number[]; numbers: Number_[]; dead: boolean }[];
  binding: number[]; questions: Question[];
}
/** What callers know about a function. */
export interface Summary extends Graph { slots: Slot[]; start: number; params: number; types: number }

export interface Group { names: string[]; slots: Slot[] }

/** What the solver has to know about the rest of the program. */
export interface World {
  /** Called at every step. It throws when the time for the check is over. */
  tick(): void;
  summary(fn: string): Summary;
  /** The type that a person wrote at a parameter, a declaration or a function, for its result. */
  typed(node: string): TypeText | undefined;
  lambda(id: string): Lambda;
  group(fn: string): Group;
  /** What a call gives by itself. */
  outcome(call: Call): Outcome | Silent;
  /** The calls that lead to this one and that it leads to, if it was solved and there are any. */
  ring(key: string): Set<string> | undefined;
  /** Notes that the body `from` makes the call `to`. Both are `shape`s. `itself`: the called thing is given to itself. */
  makes(from: string, to: string, itself: boolean): void;
  /** Whether this call, which was solved without an error or stands in the ring that is solved now, is recursion. */
  recursion(from: string, to: string, itself: boolean, now: boolean): boolean;
}
/** A call by the types of its values, the function first. `open`: the same if parts of them are not decided. */
export interface Call { key: string; values: Type[]; open: Graph | null }
/**
 * `result` and `c`, the types of a `CallFact`, are what the call gives if no use has a part in it. A result is
 * `free` if a use may still decide a number in it. `graph` says how: the result, then `c`, or for an open call its
 * values. It is null if that needs the body. `result` is null for an open call, and if the call alone is an error or
 * nothing decides it (`open`).
 */
export interface Outcome { result: Type | null; c: Type[]; free: boolean; open: boolean; graph: Graph | null }
/**
 * `bad`: an error, whatever the use. `endless`: it never repeats a type, or not soon enough. `ring`: the call that is being
 * solved and this one lead to each other. `unknown`: not solved yet; the solver has to pause.
 */
export type Silent = 'bad' | 'endless' | 'ring' | 'unknown';

export interface Env {
  locals: Map<Local, number>; pins: number[]; types: Map<string, number>;
  mono: { names: string[]; c: number[] } | null;
  trail: string[]; frame: Frame | null; own: boolean;
}

export interface CallFact { head: string; c: number[]; result: number; args: number[] }

/** Whether a number type has this operator, and what an error says about the other one. */
const takes = (op: string, t: string): boolean => op === '/' ? isFraction(t) : op === 'div' || op === '%' ? isWhole(t) : isNumber(t);
const OTHER: Record<string, string> = {
  '/': ', that is for fractions; div cuts off, or convert to a fraction first', div: ', that is for whole numbers; / divides fractions',
  '%': ', that is the rest of div and for whole numbers',
};

/** How the two texts for `endless` begin. */
const CIRCLE = 'a type would contain itself', DEEP = 'the types of these calls do not end';
/** So many types may stand inside each other in a value of a call, and so many finished calls may lead to each other. */
export const DEPTH = 256, RING = 100;
export const LOOKS = 100_000;
export const CLASSES = 200_000;
/** So many places are kept for each value that stands in a class; copies of copies would double them. */
const PLACES = 4;
/** So many calls that are an error by themselves are read in place to show it. */
const SHOWN = 30;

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
export function typeKey(head: string, of: { key: string }[]): string {
  const key = of.length ? `${head}<${of.map(t => t.key).join(',')}>` : head;
  return key.length < 300 ? key : `${head}<${hash(key, 1)}.${hash(key, 2)}>`;
}
/** Whether values of this type can be called. */
const isFunction = (head: string): boolean => head === 'print' || head.includes(':');
const shapeKey = (head: string, of: string[]): string => typeKey(head, of.map(key => ({ key })));
export const makeType = (head: string, of: Type[] = []): Type => ({
  head, of, key: typeKey(head, of), height: of.reduce((n, t) => Math.max(n, t.height + 1), 0), shape: isFunction(head) ? shapeKey(head, of.map(t => t.shape)) : '.',
});
export const OPEN = makeType('_');
export const callKey = (values: Type[]): string => `${values[0].key}(${values.slice(1).map(a => a.key).join()})`;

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
  joins: [number, number][] = [];
  /** Every join that was asked for, with the place that asked. `meeting` finds the line at which two types came together. */
  asked: { a: number; b: number; at: At }[] = []; why: At = { node: '', trail: [] };
  /** The type that a class had when it was made. */
  made: ([string, Head] | undefined)[] = []; met: ((c: number) => At | null) | null = null; open = new Set<Question>(); problems: Problem[] = [];
  due: Question[] = []; watch = new Map<number, Set<Question>>(); refused = new Set<Question>(); later = new Set<Question>();
  places: { id: string; c: number; name?: string }[] = []; calls = new Map<string, CallFact>(); looks = 0; over = false;
  /** Set in a solver that only looks for an `Outcome`: it gives up at the first error. */
  probe = false; endless = false; wrong = false;
  /** In such a solver: the key of the call that is solved. */
  key = '';
  /** Calls whose `Outcome` is needed before this round can go on. */
  wanted: Call[] = []; resting = false;
  /** Recursion that is an error by itself, and which of it was read here to show the error. */
  suspects: At[] = []; shown = new Set<string>();
  /** The type names `<T>` of the functions being read. Inside its function such a type stays any type. */
  names: { fn: string; name: string; c: number }[] = [];
  limit = LOOKS;
  /** Set to read every body in place and use no `Outcome`. `careful` in check.ts says when. */
  slow = false;
  /** Results that came from an `Outcome`, with the classes they follow from. */
  derived: [number[], number][] = [];
  /** Finished types of classes. They stay until a class breaks. */
  ice = new Map<number, Type>();
  /** What `frozen`, `height` and `shape` found in one round for classes that are not finished. */
  unfinished = new Set<number>(); heights = new Map<number, number>(); shapes = new Map<number, string>();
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
    this.begins(c, head, { of, from: new Map(at ? [[atKey(at), at]] : []), alone: false });
    return c;
  }
  begins(c: number, head: string, h: Head): void {
    this.heads[c].set(head, h);
    this.made[c] = [head, h];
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
  join(a: number, b: number, at = this.why): void {
    this.joins.push([a, b]);
    this.asked.push({ a, b, at });
  }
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
   * `q` could not be answered. An answer depends on the `state` of the classes in `q.c`, a late one on all that is
   * open inside them. Recursion that waits also looks at whether types are the same, so it is asked in every round.
   */
  waits(q: Question, late = false): void {
    if (q.k === 'call' && this.head(q.c[0]) !== null && !late) return this.next(q);
    for (const c of late ? this.allVars(q.c.slice(0, -1)) : q.c) {
      const r = this.root(c), all = this.watch.get(r);
      if (all) all.add(q);
      else this.watch.set(r, new Set([q]));
    }
  }
  apply(): void {
    while (this.joins.length) {
      this.world.tick();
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
          x.of.forEach((c, i) => this.joins.push([c, y.of[i]]));
        }
      }
      const now = this.state(a);
      if (now === 'broken') this.ice.clear();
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
    if (seen.has(c) || this.ice.has(c)) return out;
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
  frozen(c: number): Type | null {
    const r = this.root(c), h = this.head(r), old = this.ice.get(r);
    if (old || this.unfinished.has(r)) return old ?? null;
    this.unfinished.add(r);
    const of = this.inside(r).map(i => this.frozen(i));
    if (h === null || of.includes(null)) return null;
    const t = makeType(h, of as Type[]);
    this.unfinished.delete(r);
    this.ice.set(r, t);
    return t;
  }
  /** Whether there is an error somewhere in the type. */
  spoiled(c: number, seen = new Set<number>()): boolean {
    const r = this.root(c);
    if (seen.has(r) || this.ice.has(r)) return false;
    seen.add(r);
    return this.lost(r) || this.inside(r).some(o => this.spoiled(o, seen));
  }
  /** The values of a call with open parts, without the numbers that stand there. Equal ones have equal keys. */
  pattern(values: number[]): Call {
    const nodes: Graph['nodes'] = [], index = new Map<number, number>();
    const node = (c: number): number => {
      const r = this.root(c), old = index.get(r), n: Graph['nodes'][number] = { head: this.head(r), of: [], numbers: [], dead: false };
      if (old !== undefined) return old;
      index.set(r, nodes.length);
      nodes.push(n);
      n.of = this.inside(r).map(node);
      return index.get(r)!;
    };
    const binding = values.map(node), text = nodes.map(n => `${n.head ?? '_'} ${n.of.join()}`).join('; ') + ` | ${binding.join()}`;
    return { key: text.length < 300 ? text : `${hash(text, 1)}.${hash(text, 2)} open`, values: [], open: { nodes, binding, questions: [] } };
  }
  /** How many types stand inside each other. */
  height(c: number): number {
    const r = this.root(c), old = this.frozen(r)?.height ?? this.heights.get(r);
    if (old !== undefined) return old;
    this.heights.set(r, 0);
    const most = this.inside(r).reduce((n, o) => Math.max(n, this.height(o) + 1), 0);
    this.heights.set(r, most);
    return most;
  }
  /** Which functions stand in a class. What is no function, or not known yet, is a dot. */
  shape(c: number): string {
    const r = this.root(c), h = this.head(r), old = this.frozen(r)?.shape ?? this.shapes.get(r);
    if (old !== undefined) return old;
    this.shapes.set(r, '.');
    const s = h !== null && isFunction(h) ? shapeKey(h, this.inside(r).map(i => this.shape(i))) : '.';
    this.shapes.set(r, s);
    return s;
  }
  /** The same for a call. It says which calls its body makes, because no call depends on the type of a number. */
  shapeOf(x: Frame): string { return shapeKey(x.head, x.c.map(c => this.shape(c))); }
  thaw(): void {
    this.unfinished.clear();
    this.heights.clear();
    this.shapes.clear();
  }
  from(c: number): At[] {
    return [...this.heads[this.root(c)].values()].flatMap(h => [...h.from.values()]).sort(compareAt);
  }
  /** The names of all types of a class: more than one is an error. */
  types(c: number): string[] {
    return [...new Set([...this.heads[this.root(c)]].map(([h, x]) => typeName(h, h === 'option' ? [this.show(x.of[0])] : [])))].sort();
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

  ask(k: Question['k'], op: string, c: number[], at: At, env: { frame: Frame | null }, own?: string, written?: (Expr | undefined)[]): void {
    this.add({ k, op, c, at, frame: env.frame, own, written });
  }
  expr(e: Expr, env: Env, value = true): number {
    const c = this.build(e, env, value);
    if (env.own) this.places.push({ id: e.id, c });
    return c;
  }
  bool(e: Expr, env: Env, at: At): void { this.join(this.expr(e, env), this.known('bool', [], at), at); }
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
        if (e.a.exact && e.b.exact && ARITH.includes(e.op)) return this.lostClass();
        const a = this.expr(e.a, env), b = this.expr(e.b, env);
        if (ARITH.includes(e.op)) {
          const r = this.fresh();
          this.ask('arith', e.op, [a, b, r], at, env, undefined, [e.a, e.b].map(x => x.exact && x));
          return r;
        }
        this.ask('compare', e.op, [a, b], at, env, undefined, [e.a, e.b].map(x => x.exact && x));
        return this.known('bool', [], at);
      }
      case 'choice': {
        this.bool(e.c, env, at);
        const a = this.expr(e.a, env), b = this.expr(e.b, env);
        this.join(a, b, at);
        return a;
      }
      case 'to': {
        const to = this.written(e.type, env, at), from = this.expr(e.a, env);
        if (e.a.exact) this.join(from, to, at);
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
        this.join(c, this.expr(s.e, env), at);
        return;
      }
      case 'set': {
        const c = s.local ? env.locals.get(s.local) ?? this.lostClass() : this.lostClass(), v = this.expr(s.e, env);
        if (s.op === '=') return this.join(c, v, at);
        const r = this.fresh();
        this.ask('arith', s.op.slice(0, -1), [c, v, r], at, env, undefined, [undefined, s.e.exact && s.e]);
        return this.join(c, r, at);
      }
      case 'do': this.expr(s.e, env, false); return;
      case 'return': this.join(result, s.e ? this.expr(s.e, env) : this.known('void', [], at), at); return;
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
        this.join(c, this.expr(s.a, env), at);
        this.join(c, this.expr(s.b, env), at);
        this.ask('whole', '..', [c], at, env);
        return this.body(s.body, env, result);
      }
      case 'bad':
        if (s.local) env.locals.set(s.local, this.lostClass());
        return this.body(s.body, env, result);
    }
  }

  /** A hint, if one of these numbers came from `/`. */
  divided(all: Number_[]): string { return all.some(n => n.value.divided) ? '; / gives a fraction, div cuts off' : ''; }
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
        const bad = heads.findIndex(t => t !== null && !takes(q.op, t));
        if (bad >= 0) return refuse('not-possible', `${this.show(ops[bad])} has no ${q.op === '-x' ? '-' : q.op}${isNumber(heads[bad]!) ? OTHER[q.op] : ''}`, [ops[bad]]);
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
        const inner = c.map((o, i) => heads[i] === 'option' ? this.inside(o)[0] : o);
        const named = c.some((o, i) => heads[i] === null && this.named(o)) && rigid(inner[0], inner[1]);
        if (named) return named;
        if (!c.every(o => this.settled(o))) return null;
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
        return isWhole(h) ? done : refuse('not-possible', `${this.show(c[0])} is not a whole number type${this.divided(this.exacts(this.root(c[0])))}`, c);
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
    const trail = [...q.at.trail, q.at.node];
    if (h === 'print') return count(1, 'print') ?? (() => {
      this.ask('print', '', [args[0]], q.at, q);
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
      const s = this.world.summary(h.slice(3)), frame: Frame = { head: h, c: args, result: r, up: q.frame };
      return count(s.params, h.slice(3)) ?? this.enter(q, frame, s.questions.some(x => x.k === 'call'), fact,
        () => args.map((_, i) => this.closed(s, s.binding[s.start + i])),
        () => {
          const c = frame.all = this.paste(s, q.at, frame, 0);
          args.forEach((a, i) => this.join(a, c[s.start + i]));
          this.join(frame.result, c[s.start + s.params + s.types]);
          fact(c);
        });
    }
    if (h.startsWith('lambda:')) {
      const l = this.world.lambda(h.slice(7)), inside = this.inside(f), frame: Frame = { head: h, c: [...inside, ...args], result: r, up: q.frame, all: inside };
      return count(l.pins, 'the lambda', !l.params && args.length > l.pins ? '. One that ignores a value has to name it: ${ x -> .. }' : '') ?? this.enter(q, frame, true, fact,
        () => (l.params ?? []).map(p => p.type && (p.type.of || !/^[A-Z]/.test(p.type.name)) ? this.frozen(this.written(p.type, { types: new Map() } as Env, q.at)) : null),
        () => {
          this.join(frame.result, this.expr(l.body, this.lambdaEnv(l, inside, args, trail, { frame }), false));
          fact(inside);
        });
    }
    return refuse('not-possible', `${this.show(f)} cannot be called`, [f]);
  }
  /**
   * How the call `q` of a function or lambda gets its types. `read` reads the body here, in `frame`.
   *
   * RECURSION is a call with the same shape as the body in which it stands, or one that leads back to that body and gives
   * the called thing to itself, as `f(f, n)`. In a circle without such a call, every call is recursion. The types of its
   * values are finished first, and a number there that nothing decides gets its default. If they are the types of that
   * body, it is that body. Else it gives what it gives by itself, and nothing here decides anything in it.
   *
   * ANY OTHER CALL is looked up: what it gives by itself, and the numbers that are left to its use. The body
   * is read here only if that does not say all. If its types are not finished, this happens when nothing else can be answered.
   * Whether it is recursion is known only then, unless it is a call of the body itself.
   *
   * A RING is all calls with finished types that lead to each other. They have one set of types, like functions that call
   * each other, so inside a ring a call is read here once and shared.
   *
   * All this looks at the call and at the body it stands in, and never further out. So a body has the same types
   * wherever it is read, and what a call gives by itself does not depend on who asked first.
   */
  enter(q: Question, frame: Frame, loops: boolean, fact: (c: number[]) => void, header: () => (Type | null)[], read: () => void): Answer | null {
    const values = q.c.slice(0, -1), r = frame.result, types = values.map(c => this.frozen(c)), up = q.frame;
    frame.depth = (up?.depth ?? 0) + 1;
    if (frame.depth > DEPTH || values.some(c => this.height(c) > DEPTH)) return this.deep(q);
    if (this.probe && !up) return () => {
      frame.ring = new Map([[this.key, frame]]);
      read();
    };
    const call = types.includes(null) ? null : { key: callKey(types as Type[]), values: types as Type[], open: null };
    const share = (x: Frame) => () => {
      x.c.forEach((c, i) => this.join(c, frame.c[i]));
      this.join(x.result, r);
      fact(x.all!);
    };
    if (loops && up?.head === frame.head && up.c.every((c, i) => this.same(c, frame.c[i]))) return share(up);
    const from = up && this.shapeOf(up), to = this.shapeOf(frame);
    let back = loops && (!!q.back || from === to);
    const wait = () => q.back ? null : () => {
      header().forEach((t, i) => { if (t) this.join(q.c[i + 1], this.given(t, q.at.node)); });
      this.add({ ...q, due: false, back: true });
    };
    const finished = () => [frame, up!].some(x => x.c.some(c => this.unsure(c))) ? wait() : () => this.quiet(r);
    if (back && (!call || up!.c.some(c => !this.frozen(c)))) return finished();
    if (values.some(c => this.spoiled(c))) return () => q.c.forEach(c => this.quiet(c));
    if (!call && !this.resting) return Object.assign(() => { }, { late: true });
    if (!loops && !call) return read;
    const itself = values.slice(1).some(c => this.shape(c) === this.shape(values[0]));
    if (from && loops) this.world.makes(from, to, itself);
    const ask = call ?? this.pattern(values), known = this.world.outcome(ask);
    if (known === 'unknown') {
      this.wanted.push(ask);
      return null;
    }
    if (known === 'bad') back ||= itself && !!up && this.holdsItself(up);
    else if (known !== 'endless') back ||= loops && !!from && this.world.recursion(from, to, itself, known === 'ring');
    if (known !== 'endless' && back && (!call || up!.c.some(c => !this.frozen(c)))) return finished();
    if (!call && frame.head.startsWith('fn:') && typeof known === 'object') return read;
    const ring = this.ringOf(up, ask.key, known === 'ring');
    if (ring) return Object.assign(() => {
      const old = ring.get(ask.key);
      if (old) return share(old)();
      frame.ring = ring.set(ask.key, frame);
      read();
    }, { first: true });
    if (this.slow && !back) return read;
    if (known === 'endless') return this.deep(q);
    if (known !== 'bad' && known !== 'ring' && !(back && !known.result && !known.open)) {
      if (known.result && (back || !known.free)) return () => {
        const result = this.given(known.result!, q.at.node);
        this.derived.push([values, result]);
        this.join(r, result);
        fact(known.c.map(t => this.given(t, q.at.node)));
      };
      if (back) return wait();
      return !known.graph ? read : () => {
        const [result, ...c] = this.paste(known.graph!, q.at, frame, 1);
        this.derived.push([values, result]);
        this.join(r, result);
        if (!call) c.splice(0, values.length, ...frame.all!).forEach((x, i) => this.join(x, values[i]));
        fact(c);
      };
    }
    if (this.probe) this.wrong = true;
    return Object.assign(() => {
      const open = this.allVars(values), held = [...this.vars(r)].some(v => open.has(v)), more = !this.shown.has(ask.key) && this.shown.size < SHOWN;
      this.suspects.push(q.at);
      if (!held || !more) this.quiet(r);
      if (!more) return;
      this.shown.add(ask.key);
      if (!held) frame.result = this.fresh();
      read();
    }, { first: true });
  }
  /**
   * Whether the thing with the body `x` was given to itself. Not all circles of a call with an error are known, and then this
   * says what is recursion. Such a program is refused either way.
   */
  holdsItself(x: Frame): boolean {
    const itself = shapeKey(x.head, x.head.startsWith('lambda:') ? x.all!.map(c => this.shape(c)) : []);
    return x.c.some(c => this.shape(c) === itself);
  }
  /**
   * The calls of a ring that are read here already, if the body `up` belongs to the ring of the call `key`. `probe`: this solver
   * solves a call of that ring, so all of it belongs to that call.
   */
  ringOf(up: Frame | null, key: string, probe: boolean): Ring | null {
    let top = up;
    if (!up || !top) return null;
    if (probe) {
      while (top.up) top = top.up;
      return top.ring!;
    }
    const all = this.world.ring(key), inside = (x: Frame) => all!.has(this.keyOf(x));
    if (!all || !inside(up)) return null;
    while (top.up && inside(top.up)) top = top.up;
    const ring = top.ring ??= new Map();
    for (let x: Frame = up; ; x = x.up!) {
      if (!ring.has(x.key!)) ring.set(x.key!, x);
      if (x === top) return ring;
    }
  }
  /** The key of the call that a body belongs to, or an empty text if its types are not finished. */
  keyOf(x: Frame): string {
    if (x.key) return x.key;
    const inside = x.head.startsWith('lambda:') ? x.all!.length : 0, types = x.c.map(c => this.frozen(c));
    if (types.includes(null)) return '';
    return x.key = callKey([makeType(x.head, types.slice(0, inside) as Type[]), ...types.slice(inside) as Type[]]);
  }
  /** A copy of a graph. `skip`: so many steps of its places lead to the call itself. Its heads come from `at`. */
  paste(g: Graph, at: At, frame: Frame, skip: number): number[] {
    const n = g.nodes.map(() => this.fresh()), trail = [...at.trail, at.node], frames = new Map<Frame, Frame>();
    const place = (a: At) => ({ node: a.node, trail: [...trail, ...a.trail.slice(skip)] });
    const moved = (x: Frame | null): Frame => {
      if (!x?.up) return frame;
      const f = frames.get(x) ?? { head: x.head, c: x.c.map(o => n[o]), result: n[x.result], up: moved(x.up), all: x.all!.map(o => n[o]) };
      f.depth = f.up!.depth! + 1;
      frames.set(x, f);
      return f;
    };
    g.nodes.forEach((x, i) => {
      if (x.head) this.begins(n[i], x.head, { of: x.of.map(o => n[o]), from: new Map([[atKey(at), at]]), alone: false });
      this.dead[n[i]] = x.dead;
      for (const m of x.numbers) this.hold(n[i], { value: m.value, at: place(m.at) });
    });
    for (const x of g.questions) this.add({ ...x, due: false, c: x.c.map(o => n[o]), at: place(x.at), frame: moved(x.frame) });
    return g.binding.map(b => n[b]);
  }
  /** The classes on which the answer to `q` depends. Recursion that waits also looks at the body around it. */
  needed(q: Question): number[] { return q.back ? [...q.c, ...q.frame!.c] : q.c; }
  /** The type of a node of a summary, if no part of it is open. */
  closed(s: Summary, n: number, known = new Map<number, Type | null>()): Type | null {
    const { head, of } = s.nodes[n], old = known.get(n);
    if (old !== undefined) return old;
    known.set(n, null);
    const types = of.map(o => this.closed(s, o, known));
    const t = !head || types.includes(null) ? null : makeType(head, types as Type[]);
    known.set(n, t);
    return t;
  }
  /** Whether a type is still to be decided somewhere in `c`. */
  unsure(c: number): boolean { return [...this.vars(c)].some(v => !this.lost(v)); }
  /**
   * Calls that never repeat a type have to build ever deeper ones, because there are finitely many functions
   * and lambdas. The depth belongs to the type, so no order and no memory of earlier calls has a part in this.
   */
  deep(q: Question): () => void {
    if (this.probe) this.over = this.endless = true;
    return () => {
      this.problem('endless', `${DEEP}: more than ${DEPTH} inside each other, or more than ${RING} calls that lead to each other`, { node: [...q.at.trail, q.at.node][0], trail: [] });
      this.quiet(q.c[q.c.length - 1]);
    };
  }
  lambdaEnv(l: Lambda, inside: number[], pins: number[], trail: string[], x: { frame: Frame | null; own?: boolean }): Env {
    const k = l.copies.length, t = k + l.types.length;
    const env: Env = {
      locals: new Map(l.copies.map((c, i) => [c, inside[i]])), pins, types: new Map(l.types.map((n, i) => [n, inside[k + i]])),
      mono: inside.length > t ? { names: this.world.group(l.owner).names, c: inside.slice(t) } : null,
      trail, frame: x.frame, own: !!x.own,
    };
    l.params?.forEach((p, i) => {
      if (p.type) this.join(pins[i], this.written(p.type, env, { node: p.id, trail }), { node: p.id, trail });
      if (p.local) env.locals.set(p.local, pins[i]);
      this.place(p.id, pins[i], env, p.name);
    });
    return env;
  }

  // Rounds

  /** The classes whose numbers wait for `q`. Recursion decides its result, but not its values. */
  holds(q: Question): number[] {
    if (q.k === 'call') return q.back ? q.c.slice(-1) : q.c;
    if (q.k !== 'arith' && q.k !== 'compare' || q.tied) return [];
    return (q.k === 'arith' ? q.c.slice(0, -1) : q.c).some(c => !this.settled(c)) ? q.c : [];
  }
  /** The open classes in `all`. Each class is visited once, also if it stands in many of them. */
  allVars(all: Iterable<number>): Set<number> {
    const out = new Set<number>(), seen = new Set<number>();
    for (const c of all) this.vars(c, true, out, seen);
    return out;
  }
  /**
   * Adds to `from` all open classes that share an open question with one of them, step by step. Returns the questions. It goes
   * from an open class up to all classes that hold it, and from a question down to what is in it, each class once.
   */
  linked(from: Set<number>): Set<Question> {
    const out = new Set<Question>(), above = new Map<number, number[]>(), at = new Map<number, Question[]>(), up = new Set<number>(), down = new Set<number>();
    const enter = (c: number): void => {
      if (above.has(c)) return;
      above.set(c, []);
      for (const h of this.heads[c].values()) for (const o of h.of.map(o => this.root(o))) {
        enter(o);
        above.get(o)!.push(c);
      }
    };
    for (const q of this.open) for (const c of new Set(this.needed(q).map(c => this.root(c)))) {
      enter(c);
      at.get(c)?.push(q) ?? at.set(c, [q]);
    }
    const todo = [...from];
    while (todo.length) {
      const c = this.root(todo.pop()!);
      if (up.has(c)) continue;
      up.add(c);
      todo.push(...above.get(c) ?? []);
      for (const q of at.get(c) ?? []) if (!out.has(q)) {
        out.add(q);
        const more = new Set<number>();
        for (const x of this.needed(q)) this.vars(x, true, more, down);
        for (const v of more) if (!from.has(v)) {
          from.add(v);
          todo.push(v);
        }
      }
    }
    return out;
  }
  /** Questions that must have the same answer become one. Returns whether anything changed. */
  merge(params: number[]): boolean {
    const uses = new Map<number, number>(), inner = [...params];
    for (const q of this.open) for (const c of q.c) {
      const r = this.root(c);
      uses.set(r, (uses.get(r) ?? 0) + 1);
      if (this.heads[r].size) inner.push(r);
    }
    const bound = this.allVars(inner);
    const key = (c: number): string => {
      const r = this.root(c), n = this.numbers[r];
      if (this.heads[r].size || !n.size || bound.has(r) || uses.get(r) !== 1) return String(r);
      return 'n' + [...n.keys()].sort().join();
    };
    const groups = new Map<string, Question[]>(), frames = new Map<Frame | null, number>();
    for (const q of this.open) {
      const c = q.k === 'arith' ? q.c.slice(0, -1) : q.c;
      if (q.back && !frames.has(q.frame)) frames.set(q.frame, frames.size);
      const k = `${q.k} ${q.op} ${q.k === 'call' && q.own ? q.own : ''} ${q.back ? frames.get(q.frame) : ''} ${c.map(key).join()}`;
      groups.get(k)?.push(q) ?? groups.set(k, [q]);
    }
    if (groups.size === this.open.size) return false;
    for (const g of groups.values()) {
      const first = g.reduce((a, b) => compareAt(a.at, b.at) <= 0 ? a : b);
      for (const q of g) if (q !== first) {
        q.c.forEach((c, i) => this.join(c, first.c[i], q.at));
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
  /**
   * Asks `due` about one frozen state and applies the answers together. Returns whether there were any, or null to
   * stop: at a limit, or because the results of other calls are `wanted`. Then the same round is asked again later.
   */
  round(due: Question[]): boolean | null {
    this.thaw();
    this.looks += due.length;
    if (this.looks > this.limit || this.parent.length > CLASSES) {
      this.over = true;
      return null;
    }
    if (this.random) this.random.shuffle(due);
    const go: [Question, Answer][] = [], answers = due.map(q => {
      this.world.tick();
      return [q, this.answer(q)] as const;
    });
    if (this.stops()) {
      this.looks -= due.length;
      due.forEach(q => this.next(q));
      return null;
    }
    for (const [q, a] of answers) {
      this.refused.delete(q);
      this.later.delete(q);
      if (a && !a.refusal && !a.late) {
        go.push([q, a]);
        continue;
      }
      if (a) (a.late ? this.later : this.refused).add(q);
      this.waits(q, a?.late);
    }
    this.give(go);
    return go.length > 0;
  }
  /** Whether a round has to end here. Wanted calls come before an error that is known already: they may be endless. */
  stops(): boolean {
    if (!this.wanted.length && this.wrong) this.over = true;
    this.wrong = false;
    return this.over || this.wanted.length > 0;
  }
  give(go: [Question, Answer][]): void {
    if (go.some(([, a]) => a.first)) go.sort((a, b) => compareQuestions(a[0], b[0]));
    for (const [q, a] of go) {
      this.open.delete(q);
      this.why = q.at;
      a();
    }
  }
  /** Nothing else can be answered: now the late answers, or the refusals, again from one frozen state. */
  rest(of: Set<Question>): boolean | null {
    this.thaw();
    this.resting = true;
    const go = [...of].filter(q => this.open.has(q)).map((q): [Question, Answer] => [q, this.answer(q) ?? (() => { })]);
    this.resting = false;
    if (this.stops()) return null;
    of.clear();
    this.give(go);
    return go.length > 0;
  }
  /** To be called again as long as there are `wanted` calls, after they were solved: `solved` in check.ts. */
  run(params: number[]): void {
    this.wanted = [];
    for (; ;) {
      this.apply();
      const now = this.round(this.take());
      if (now === null) return;
      if (now) continue;
      const more = this.later.size ? this.rest(this.later) : this.refused.size ? this.rest(this.refused) : false;
      if (more === null) return;
      if (this.probe && this.problems.length) this.over = true;
      if (more) continue;
      const wait = [...this.open].filter(q => (q.k === 'arith' || q.k === 'compare' && q.op !== '==' && q.op !== '!=') && !q.tied);
      if (wait.length) {
        for (const q of wait) {
          const why = q.op !== '-x' && this.rigid(q.c[0], q.c[1]);
          if (why) {
            this.open.delete(q);
            this.refuse(q, 'two-types', `${this.label(q.c[0])} ${q.op} ${this.label(q.c[1])}: ${why}`, [q.c[0], q.c[1]]);
            continue;
          }
          q.c.forEach(c => this.join(c, q.c[0], q.at));
          q.tied = true;
          this.next(q);
        }
        continue;
      }
      if (this.merge(params)) continue;
      const held = this.allVars([...params, ...[...this.open].flatMap(q => this.holds(q))]);
      const all = this.parent.map((_, c) => c).filter(c => this.parent[c] === c && !this.heads[c].size && this.numbers[c].size);
      let free = all.filter(c => !held.has(c));
      if (!free.length) {
        const linked = this.allVars(params);
        this.linked(linked);
        free = all.filter(c => !linked.has(c));
      }
      if (!free.length) return;
      const divided = new Set([...this.open].filter(q => q.k === 'arith' && q.op === '/').map(q => this.root(q.c[0])));
      for (const c of free) {
        const fraction = divided.has(c) || this.exacts(c).some(n => n.value.point || n.value.d !== 1n);
        this.touch(c);
        this.begins(c, fraction ? 'f32' : 's32', { of: [], from: new Map(this.exacts(c).map(n => [atKey(n.at), n.at])), alone: true });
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
    /** What leads to nothing is in no circle. Few classes are left, mostly none. */
    const count = new Map(roots.map(c => [c, below(c).length])), above = new Map<number, number[]>(), ends = roots.filter(c => !count.get(c));
    for (const c of roots) for (const o of below(c)) above.get(o)?.push(c) ?? above.set(o, [c]);
    for (let c = ends.pop(); c !== undefined; c = ends.pop()) for (const o of above.get(c) ?? []) {
      count.set(o, count.get(o)! - 1);
      if (!count.get(o)) ends.push(o);
    }
    const near = new Map(roots.filter(c => count.get(c)).map(c => [c, reach(c)]));
    const inCircle = [...near].filter(([c, r]) => r.has(c)).map(([c]) => c);
    const done = new Set<number>();
    for (const c of inCircle) {
      if (done.has(c)) continue;
      const circle = inCircle.filter(d => near.get(c)!.has(d) && near.get(d)!.has(c));
      circle.forEach(d => done.add(d));
      if (circle.some(d => this.heads[d].size > 1)) continue;
      const from = circle.flatMap(d => this.from(d)).sort(compareAt);
      this.problem('endless', `${CIRCLE}${this.bound(circle)}`, from[0], from);
      for (const d of circle) {
        this.heads[d].clear();
        this.dead[d] = true;
      }
    }
  }
  /** A hint, if one of these types is a lambda that calls a function of its own group. */
  bound(circle: number[]): string {
    for (const h of circle.flatMap(c => [...this.heads[c].keys()]).filter(h => h.startsWith('lambda:')).sort()) {
      const l = this.world.lambda(h.slice(7)), names = this.world.group(l.owner).names.filter(n => l.calls.has(n));
      if (names.length) return `. This lambda calls ${names[0]}, so it is a part of the types of ${names[0]}, and ${names[0]} cannot give it back or take it. A lambda can that is given to itself, as f(f, x)`;
    }
    return '';
  }
  verdict(): void {
    this.errors();
    if (this.suspects.length && !this.problems.length) this.problem('not-possible', 'by itself this call has an error', [...this.suspects].sort(compareAt)[0]);
  }
  errors(): void {
    this.circles();
    // One mistake: such a type also makes calls that never end.
    if (this.problems.some(p => p.text.startsWith(CIRCLE))) this.problems = this.problems.filter(p => !p.text.startsWith(DEEP));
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
        const from = this.from(c), all = heads.map(([h, x]) => typeName(h, h === 'option' ? [this.show(x.of[0])] : []));
        const names = heads.map(([h], i) => all[i] === 'lambda' ? `lambda ${h.slice(7)}` : all[i]).sort();
        this.problem('two-types', `${names.join(' and ')} for one value`, from[0], from);
        // A number that nothing else decides is at fault itself, and that place is named already.
        const meets = heads.some(([, x]) => x.alone) ? null : this.meeting(c), last = this.problems.at(-1)!;
        if (meets && atKey(meets) !== atKey(last.at)) last.meets = meets;
      } else if (heads.length) {
        if (this.told[c] && !isNumber(heads[0][0]) || heads[0][1].alone && this.dead[c]) return;
        for (const n of this.exacts(c)) if (!fits(n.value, heads[0][0]))
          this.problem('no-fit', `${showExact(n.value)} does not fit in ${this.show(c)}${isWhole(heads[0][0]) && this.divided([n]) || (heads[0][1].alone ? '; write a type' : '')}`, n.at, heads[0][1].alone ? [] : this.from(c));
      }
    });
  }
  /**
   * The place at which two types of the class `c` came together. All joins are done again in the order of their places, and the
   * one that brings the second type is it. The order in which the solver worked has no part in this; the order of the lines has.
   */
  meeting(c: number): At | null {
    this.met ??= (() => {
      const parent = this.parent.map((_, x) => x), met = new Map<number, At>();
      const heads = parent.map(x => this.made[x] && new Map([[this.made[x][0], this.made[x][1].of]]));
      const root = (x: number): number => {
        while (parent[x] !== x) x = parent[x] = parent[parent[x]];
        return x;
      };
      for (const { a, b, at } of [...this.asked].sort((x, y) => compareAt(x.at, y.at))) for (const todo = [[a, b]]; todo.length;) {
        const [x, y] = todo.pop()!.map(x => root(x));
        if (x === y) continue;
        parent[y] = x;
        const [mine, other] = [heads[x], heads[y]], here = met.get(x) ?? met.get(y);
        if (here) met.set(x, here);
        if (!mine) heads[x] = other;
        else if (other) {
          for (const [h, of] of other) {
            const old = mine.get(h);
            if (old) old.forEach((o, i) => todo.push([o, of[i]]));
            else mine.set(h, of);
          }
          if (mine.size > 1 && !met.has(x)) met.set(x, at);
        }
      }
      return (x: number) => {
        const at = met.get(root(x));
        return at?.node ? at : null;
      };
    })();
    return this.met(c);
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
    const S = this.allVars(params);
    if (S.size) this.parent.forEach((p, c) => { if (p === c && !this.heads[c].size && this.numbers[c].size) S.add(c); });
    const reached = new Set<Question>();
    for (let moved = true; moved;) {
      moved = false;
      for (const q of this.open) {
        this.world.tick();
        if (q.k !== 'arith' && q.k !== 'compare' && q.k !== 'call') continue;
        const ops = q.k === 'arith' ? q.c.slice(0, -1) : q.k === 'call' ? [q.c[0]] : q.c;
        if (!ops.every(o => this.settled(o) || S.has(this.root(o)))) continue;
        if (!this.needed(q).some(c => [...this.vars(c)].some(v => S.has(v)))) continue;
        reached.add(q);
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
      if (q.back && !said.size && !reached.has(q) && !q.c.slice(0, -1).some(c => this.unsure(c))) {
        this.problem('undecided', 'nothing decides what this call gives', q.at);
        continue;
      }
      const v = q.c.flatMap(c => missing(c));
      say([...new Set(v)], 'the types here', q.at);
    }
  }
}

export { isFraction };
