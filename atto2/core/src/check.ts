/**
 * The type checker of atto. It knows nothing about C++.
 *
 * First pass: functions
 * =====================
 * Functions are taken in groups, callees first. A group is a function, or several that call each
 * other. The solver reads the bodies of a group once, with the parameters open, and leaves a
 * `Summary`: the types, and the questions that only a use can answer. These are what the function
 * needs. Callers get a fresh copy of it for each call.
 *
 *   inside a group   a call uses the group's own types: one set of types for the whole group
 *   whole header     a function that calls itself and has every type of its header written is known
 *                    by the header alone. It may call itself with other types. What its body needs
 *                    does not travel to callers; it is checked for each instance
 *
 * Second pass: instances
 * ======================
 * It starts at every function without open types and follows the calls. An instance is a body with
 * finished types: `binding` for a function (the types of its whole group), or the types of what a
 * lambda copies and gets. The body is solved again with these as known. The result is a type for
 * every place and an instance for every call. The generator, the interpreter and the view use only
 * this.
 *
 * An error found here belongs to a use. It is shown for every call in a function without open types
 * that leads to it, with the calls between.
 *
 * Calls by themselves
 * ===================
 * In both passes a solver asks `outcome` what a call gives by itself. `find` solves each such call once,
 * with a list of jobs and no recursion. A call that needs types without an end, or that stands in a ring of too many
 * calls, is `endless`, and so is every call that leads to it.
 *
 * Calls that lead back to each other are a ring and are solved together, each once as the start, so the place where a
 * ring was entered has no part in it. `made` says which bodies make which calls, by shape: only the functions in the types
 * count. This is known before any number has a type, and it decides what is recursion.
 *
 * Order
 * =====
 * Nothing depends on the order of functions: groups are named by content, instances are numbered by
 * their types, and errors are sorted by place. `seed` shuffles all inner orders, for the tests.
 *
 * Errors, views and time
 * ======================
 * A function with an error still has types where they are known. Those of a function with a line that cannot be read, and of the
 * lambdas in a function with an error, are only for people: `forView` finds them at the end, says nothing about errors, and has
 * no part in anything else.
 *
 * `milliseconds` ends a check that takes too long. That is no error of the program and no limit of the language: `stopped`
 * says that the answer is not complete, and nothing runs or is built from it.
 *
 * language.md 11.4 and 11.7.
 */
import { compareAt, compareNodes, compareQuestions, makeType, OPEN, Random, Solver, LOOKS, atKey, typeName, RING, type Call, type Env, type Frame, type Graph, type Group, type Outcome, type Problem, type Question, type Silent, type Slot, type Summary, type Type, type World } from './solve.ts';
import { exprText, typeText as writtenText } from './print.ts';
import { isNumber, showExact } from './number.ts';
import { resolve, returnsValue } from './names.ts';
import { walkBody, type Fault, type Fn, type Lambda, type Place, type TypeText, type Unit } from './syntax.ts';

/** Instances of functions with a whole header inside each other; instances, and different finished calls, in a program. */
const NESTED = 64;
export const INSTANCES = 10_000, CALLS = 10_000;

/** `numbers`: the values of the numbers in it that are written in another way, such as `1 / 2`. */
export interface Need { text: string; node: string; trail: string[]; numbers: string[]; ports: string[] }
/** An open type of a header and what can stand there at most. The needs say it exactly. */
export interface Open { name: string; fits: string }
export interface Typed { node: string; name?: string; type: string }

/** What a kept graph costs: its places, and the ways to them, which are long in deep calls. */
const weight = (g: Graph) => g.nodes.reduce((n, x) => x.numbers.reduce((n, m) => n + m.at.trail.length, n + 1), 0) + g.questions.reduce((n, q) => n + q.at.trail.length, 0);
const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export interface FnInfo {
  fn: Fn; bad: boolean; closed: boolean; header: boolean; summary: Summary;
  needs: Need[]; params: string[]; result: string; open: Open[]; places: Typed[];
}
/** A lambda read by itself, with its own values open. The type of a place that it copies is the one of its function. */
export interface LambdaInfo { lambda: Lambda; needs: Need[]; params: string[]; result: string; open: Open[]; places: Typed[] }

export type Target = { print: true } | { print: false; to: Instance };

export interface Instance {
  key: string; fn: Fn | null; lambda: Lambda | null; no: number;
  binding: Type[]; inside: Type[]; args: Type[]; result: Type;
  types: Map<string, Type>; calls: Map<string, Target>; problems: Problem[]; nesting: number;
}

/** `late`: found in the second pass, so no list of needs showed it. */
export interface CheckError extends Fault { trail: string[]; causes: string[]; meets?: string; late: boolean }

export interface Checked {
  unit: Unit; places: Map<string, Place>; functions: FnInfo[]; lambdas: LambdaInfo[]; instances: Instance[]; main: Instance | null; errors: CheckError[]; looks: number;
  /** The time was over before all was checked. */
  stopped: boolean;
}

class OutOfTime extends Error { }
export interface Options { seed?: number; milliseconds?: number }

/** So many looks at questions for all calls that are solved by themselves. What is kept of them counts too, see `weight`. */
const WORK = 400_000;

/**
 * A call that is being solved by itself. `todo`: the calls that it needs first. `alone`: no
 * use decides anything any more.
 */
interface Job { call: Call; s: Solver; c: number[]; result: number; alone: boolean; graph: Graph | null }
/**
 * Calls that lead to each other, or one call. Each is solved with all bodies of the ring in place. `todo`: the
 * members that are not solved yet; `wanted`: the calls outside that the current one needs first. `guesses`: what `recursion`
 * said before all calls of the ring were known. If one was wrong, the ring is solved again.
 */
interface Round { ring: Map<string, Call>; todo: Call[]; done: Map<string, Outcome | 'bad'>; job: Job | null; wanted: Call[]; guesses: [string, string, boolean][] }

/** Groups that lead to each other, callees first. A list and not a recursion, so chains may be long. */
function components(names: string[], edges: (n: string) => string[]): string[][] {
  const out: string[][] = [], index = new Map<string, number>(), low = new Map<string, number>(), stack: string[] = [], on = new Set<string>();
  const way: { n: string; left: string[] }[] = [];
  const visit = (n: string) => {
    index.set(n, index.size);
    low.set(n, index.get(n)!);
    stack.push(n);
    on.add(n);
    way.push({ n, left: [...edges(n)].reverse() });
  };
  for (const first of names) {
    if (!index.has(first)) visit(first);
    while (way.length) {
      const { n, left } = way.at(-1)!, m = left.pop();
      if (m !== undefined) {
        if (!index.has(m)) visit(m);
        else if (on.has(m)) low.set(n, Math.min(low.get(n)!, index.get(m)!));
        continue;
      }
      way.pop();
      const up = way.at(-1)?.n;
      if (up !== undefined) low.set(up, Math.min(low.get(up)!, low.get(n)!));
      if (low.get(n) !== index.get(n)) continue;
      const group = stack.splice(stack.lastIndexOf(n));
      group.forEach(m => on.delete(m));
      out.push(group.sort());
    }
  }
  return out;
}

export class Checker implements World {
  unit: Unit; random?: Random; fns = new Map<string, Fn>(); infos = new Map<string, FnInfo>(); lambdas = new Map<string, Lambda>();
  groups = new Map<string, Group>(); alone = new Set<string>(); places = new Map<string, Place>(); errors: CheckError[] = []; bad = new Set<string>();
  late = false; outcomes = new Map<string, Outcome | 'bad'>(); endless = new Set<string>(); rings = new Map<string, Set<string>>(); current: Round | null = null; made = new Map<string, Map<string, boolean>>(); circles = [new Map<string, string[]>(), new Map<string, string[]>()]; work = 0; many = false; reaches: Set<string> | null = null; instances = new Map<string, Instance>(); parents = new Map<Instance, [Instance, string][]>(); looks = 0;
  ticks = 0; until = Infinity; described = new Map<string, LambdaInfo>(); later: (() => void)[] = [];

  constructor(unit: Unit, { seed, milliseconds }: Options = {}) {
    this.unit = unit;
    if (milliseconds !== undefined) this.until = Date.now() + milliseconds;
    if (seed !== undefined) this.random = new Random(seed);
    for (const fault of [...unit.errors, ...resolve(unit)]) {
      this.errors.push({ ...fault, trail: [], causes: [], late: false });
      if (fault.node) this.bad.add(fault.node.split('#')[0]);
    }
    for (const f of unit.fns) {
      this.fns.set(f.name, f);
      if (f.broken) this.bad.add(f.name);
      [f, ...f.params].forEach(p => this.places.set(p.id, p));
      walkBody(f.body, s => this.places.set(s.id, s), e => {
        this.places.set(e.id, e);
        if (e.k !== 'lambda') return;
        this.lambdas.set(e.id, e);
        e.params?.forEach(p => this.places.set(p.id, p));
      });
    }
  }

  tick = (): void => { if (!(this.ticks++ & 31) && Date.now() > this.until) throw new OutOfTime(); };
  typed(node: string): TypeText | undefined {
    const p = this.places.get(node);
    return !p ? undefined : 'result' in p ? p.result as TypeText | undefined : 'type' in p && !('k' in p && p.k === 'to') ? p.type as TypeText | undefined : undefined;
  }
  summary(fn: string): Summary { return this.infos.get(fn)!.summary; }
  lambda(id: string): Lambda { return this.lambdas.get(id)!; }
  group(fn: string): Group { return this.groups.get(fn)!; }

  // Calls that are solved by themselves, each once

  outcome(call: Call): Outcome | Silent {
    if (this.current?.ring.has(call.key)) return 'ring';
    return this.endless.has(call.key) ? 'endless' : this.outcomes.get(call.key) ?? 'unknown';
  }
  ring(key: string): Set<string> | undefined { return this.rings.get(key); }
  makes(from: string, to: string, itself: boolean): void {
    const all = this.made.get(from) ?? new Map<string, boolean>();
    this.made.set(from, all.set(to, itself));
  }
  /**
   * All that a solved call leads to is known, so its circles never change. In the ring that is solved `now` this is a guess, and
   * `find` looks at it again.
   */
  recursion(from: string, to: string, itself: boolean, now: boolean): boolean {
    if (from === to || now && itself) return true;
    if (!now) return this.circle(from, to, true) && (itself || this.circle(from, to, false));
    const is = this.circle(from, to, false, new Map());
    this.current!.guesses.push([from, to, is]);
    return is;
  }
  /**
   * Whether two calls lead to each other. `all`: also through calls that give a thing to itself. All that a solved call
   * leads to is known, so its circles never change, and `known` keeps them.
   */
  circle(from: string, to: string, all: boolean, known = this.circles[Number(all)]): boolean {
    const old = this.circles[Number(all)], next = (n: string) => [...this.made.get(n) ?? []].filter(([m, i]) => !old.has(m) && (all || !i && m !== n)).map(([m]) => m);
    if (!old.has(to)) for (const g of components([to], next)) g.forEach(n => known.set(n, g));
    const of = (n: string) => known.get(n) ?? old.get(n);
    return !!of(from) && of(from) === of(to);
  }
  /** Runs `s` to its end, and solves the calls that it asks for on the way. */
  solved(s: Solver, params: number[]): void {
    for (s.run(params); s.wanted.length && !s.over; s.run(params)) {
      this.inOrder(s.wanted).forEach(call => { if (this.outcome(call) === 'unknown') this.find(call); });
      if (this.many) s.over = true;
    }
  }
  inOrder(calls: Call[]): Call[] { return calls.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0); }
  begin(call: Call): Job {
    const s = new Solver(this, this.random), at = { node: '', trail: [] }, result = s.fresh();
    const c = call.open ? s.paste(call.open, at, { head: '', c: [], result, up: null }, 0) : call.values.map(t => s.given(t, ''));
    s.probe = true;
    s.key = call.key;
    s.ask('call', '', [...c, result], at, { frame: null }, 'call');
    return { call, s, c, result, alone: false, graph: null };
  }
  /**
   * Solves `call` and all that it leads to. A list and not a recursion, so a chain of calls may be long.
   *
   * If a call needs one that waits for it further out, all calls between them are a ring. What was found for them so far is forgotten,
   * and each is solved again by itself, with the bodies of the whole ring in place. So it has no part in the result
   * where the ring was entered. Whether a call is endless is a fact about the call too: some way from it never comes to an end.
   */
  find(call: Call): void {
    const begin = (calls: Call[]): Round => ({ ring: new Map(calls.map(c => [c.key, c])), todo: calls, done: new Map(), job: null, wanted: [], guesses: [] });
    const rounds = [begin([call])];
    let calls = 1;
    while (rounds.length) {
      const now = this.current = rounds.at(-1)!, next = now.wanted.pop();
      if (this.many || now.ring.size > RING || next && this.endless.has(next.key)) {
        if (!this.many) for (const r of rounds) r.ring.forEach((_, key) => this.endless.add(key));
        break;
      }
      if (next) {
        if (now.ring.has(next.key) || this.outcomes.has(next.key)) continue;
        const from = rounds.findIndex(r => r.ring.has(next.key));
        if (from >= 0) rounds.push(begin(rounds.splice(from).flatMap(r => [...r.ring.values()])));
        else {
          rounds.push(begin([next]));
          if (this.outcomes.size + ++calls > CALLS) this.many = true;
        }
        continue;
      }
      if (now.job) {
        const { job } = now, looks = job.s.looks, found = this.step(job);
        if ((this.work += job.s.looks - looks) > WORK) this.many = true;
        if (found === 'endless') {
          this.endless.add(job.call.key);
          now.wanted = [job.call];
        } else if (found) {
          now.done.set(job.call.key, found);
          if (found !== 'bad' && found.graph) this.work += Math.ceil(weight(found.graph) / 100);
          if (this.work > WORK) this.many = true;
          now.job = null;
        } else now.wanted = this.inOrder(job.s.wanted);
        continue;
      }
      const member = now.todo.pop();
      if (member) now.job = this.begin(member);
      else if (now.guesses.some(([from, to, is]) => this.circle(from, to, false, new Map()) !== is)) rounds.splice(-1, 1, begin([...now.ring.values()]));
      else {
        const all = new Set(now.ring.keys());
        for (const [key, found] of now.done) this.outcomes.set(key, found);
        if (all.size > 1) all.forEach(key => this.rings.set(key, all));
        calls -= all.size;
        rounds.pop();
      }
    }
    this.current = null;
  }
  /** Goes on with a job. Null: it needs other calls first. */
  step(job: Job): Outcome | 'bad' | 'endless' | null {
    const { s, result: r, call } = job, c = () => call.open ? job.c : s.calls.get('call')!.c;
    s.run(job.alone ? [] : [r, ...call.open ? job.c : []]);
    if (s.endless) return 'endless';
    const none = { result: null, c: [], free: true };
    if (s.over) return job.alone && s.looks <= s.limit ? { ...none, open: false, graph: job.graph } : 'bad';
    if (s.wanted.length) return null;
    s.verdict();
    const rest = [...s.open].filter(q => q.k !== 'header');
    const open = rest.length > 0 || s.allVars([r, ...c()]).size > 0, alone = () => ({ result: s.type(r), c: c().map(x => s.type(x)) });
    if (job.alone) return { ...none, ...s.problems.length || open ? {} : alone(), open: !s.problems.length && open, graph: job.graph };
    if (s.problems.length) return 'bad';
    if (!open && !call.open) return { ...alone(), free: false, open: false, graph: null };
    const from = [r, ...c()], near = this.belonging(s, from), all = rest.every(q => near.includes(q));
    if (all && (call.open || !rest.some(q => q.k === 'call'))) job.graph = this.graph(s, from, near);
    if (call.open) return { ...none, open: true, graph: job.graph };
    job.alone = true;
    return this.step(job);
  }

  slots(names: string[]): Slot[] {
    return names.flatMap(n => {
      const f = this.fns.get(n)!;
      return [...f.params.map(p => ({ fn: n, name: p.name, kind: 'param' as const })),
        ...f.types.map(t => ({ fn: n, name: t, kind: 'type' as const })), { fn: n, name: 'result', kind: 'result' as const }];
    });
  }
  own(fn: string, slots: Slot[]) { return { start: slots.findIndex(s => s.fn === fn), count: slots.filter(s => s.fn === fn).length }; }
  report(p: Problem, before: string[] = []): void {
    const at = this.places.get(p.at.node)!;
    const causes = [...new Map(p.causes.map(c => [atKey(c), c])).values()].sort(compareAt).map(c => c.node);
    this.errors.push({ code: p.code, text: p.text, node: p.at.node, line: at.line, column: at.column, trail: [...before, ...p.at.trail], causes: [...new Set(causes)], ...p.meets && { meets: p.meets.node }, late: this.late });
  }

  // First pass

  order(): string[][] {
    const names = [...this.fns.keys()], out: string[][] = [];
    if (this.random) this.random.shuffle(names);
    const edges = (n: string) => [...this.fns.get(n)!.mentions].filter(m => this.fns.has(m));
    for (const group of components(names, edges)) {
      const loops = group.length > 1 || edges(group[0]).includes(group[0]);
      const whole = loops ? group.filter(n => this.fns.get(n)!.result && this.fns.get(n)!.params.every(p => p.type)) : [];
      whole.forEach(n => this.alone.add(n));
      const rest = group.filter(n => !whole.includes(n));
      out.push(...components(rest, n => edges(n).filter(m => rest.includes(m))), ...whole.map(n => [n]));
    }
    for (const g of out) {
      const group = { names: g, slots: this.slots(g) };
      g.forEach(n => this.groups.set(n, group));
    }
    for (const n of this.alone) this.infos.set(n, { fn: this.fns.get(n)!, bad: false, closed: false, header: true, summary: this.headerOnly(n), needs: [], params: [], result: '', open: [], places: [] });
    return out;
  }
  loops(group: string[]): boolean {
    return !this.alone.has(group[0]) && (group.length > 1 || this.fns.get(group[0])!.mentions.has(group[0]));
  }
  /** Classes for the header of `names`, in the order of their slots. */
  header(s: Solver, names: string[]): number[] {
    return names.flatMap(n => {
      const f = this.fns.get(n)!, types = new Map(f.types.map(t => [t, s.fresh()]));
      const env = this.env(types);
      const params = f.params.map(p => p.type ? s.written(p.type, env, { node: p.id, trail: [] }) : s.fresh());
      const result = f.result ? s.written(f.result, env, { node: f.id, trail: [] })
        : f.broken ? s.lostClass() : returnsValue(f) ? s.fresh() : s.known('void', [], { node: f.id, trail: [] });
      return [...params, ...types.values(), result];
    });
  }
  env(types: Map<string, number>, frame: Frame | null = null): Env {
    return { locals: new Map(), pins: [], types, mono: null, trail: [], frame, own: true };
  }
  /** For a check that was stopped: a function as its header has it. */
  unknown(f: Fn): FnInfo {
    const s = new Solver(this), c = this.header(s, [f.name]), names = new Map(f.types.map((t, i) => [s.root(c[f.params.length + i]), t]));
    s.apply();
    return {
      fn: f, bad: this.bad.has(f.name), header: this.alone.has(f.name), closed: false, summary: this.headerOnly(f.name), needs: [], open: [], places: [],
      params: f.params.map((_, i) => s.show(c[i], names)), result: s.show(c.at(-1)!, names),
    };
  }
  /** `loose`: also a function with lines that could not be read. */
  body(s: Solver, name: string, names: string[], slots: Slot[], c: number[], loose = false): void {
    const f = this.fns.get(name)!, { start } = this.own(name, slots), n = f.params.length;
    const env = this.env(new Map(f.types.map((t, i) => [t, c[start + n + i]])), { head: 'fn:' + name, c: c.slice(start, start + n), result: c[start + n + f.types.length], up: null, all: c });
    if (this.loops(names)) env.mono = { names, c };
    f.params.forEach((p, i) => {
      env.locals.set(p.local!, c[start + i]);
      s.places.push({ id: p.id, c: c[start + i], name: p.name });
    });
    if (!f.broken || loose) s.body(f.body, env, c[start + n + f.types.length]);
  }
  /** The body of a lambda, read by itself. */
  lambdaBody(s: Solver, l: Lambda, inside: number[], pins: number[], result: number): void {
    const frame: Frame = { head: `lambda:${l.id}`, c: [...inside, ...pins], result, up: null, all: inside };
    s.join(result, s.expr(l.body, s.lambdaEnv(l, inside, pins, [], { frame, own: true }), false));
  }
  headerOnly(name: string): Summary {
    const s = new Solver(this), c = this.header(s, [name]), slots = this.slots([name]);
    if (this.bad.has(name)) c.forEach(x => { if (s.head(x) === null) s.poison(x); });
    const params = this.fns.get(name)!.params.length;
    if (this.alone.has(name) && !this.bad.has(name)) s.ask('header', name, c.slice(0, params), { node: this.fns.get(name)!.id, trail: [] }, { frame: null });
    s.apply();
    return this.export(s, name, slots, c, [...s.open]);
  }
  export(s: Solver, name: string, slots: Slot[], binding: number[], questions: Question[]): Summary {
    const f = this.fns.get(name)!;
    return { slots, start: this.own(name, slots).start, params: f.params.length, types: f.types.length, ...this.graph(s, binding, questions) };
  }
  /** The part of a solver that `binding` and `questions` speak of. A frame without `up` is the called body; the reader puts its own there. */
  graph(s: Solver, binding: number[], questions: Question[]): Graph {
    const index = new Map<number, number>(), nodes: Graph['nodes'] = [], frames = new Map<Frame, Frame>();
    const node = (c: number): number => {
      const r = s.root(c), seen = index.get(r);
      if (seen !== undefined) return seen;
      const i = nodes.length, n: Graph['nodes'][number] = { head: s.head(r), of: [], numbers: [], dead: s.dead[r] };
      index.set(r, i);
      nodes.push(n);
      if (n.head) n.of = s.inside(r).map(node);
      else n.numbers = s.exacts(r);
      return i;
    };
    const frame = (x: Frame | null): Frame | null => {
      if (!x?.up) return null;
      const f = frames.get(x) ?? { head: x.head, c: x.c.map(node), result: node(x.result), up: frame(x.up) ?? { head: '', c: [], result: 0, up: null }, all: x.all!.map(node) };
      frames.set(x, f);
      return f;
    };
    return { binding: binding.map(node), questions: questions.map(q => ({ ...q, c: q.c.map(node), own: undefined, frame: q.k === 'call' ? frame(q.frame) : null })), nodes };
  }
  /** The questions that belong to the classes `from`, step by step through shared open classes. */
  belonging(s: Solver, from: number[]): Question[] {
    const out = s.linked(s.allVars(from));
    return [...out].sort(compareQuestions);
  }
  /**
   * Solves with the results of finished calls looked up. If that finds an error, solves again with every
   * body read in place, and the errors of that count, so that the shortcut changes no message. If that takes too
   * many steps, the errors of the first count.
   */
  careful<T extends { s: Solver }>(solve: (s: Solver) => T): T {
    const one = (slow: boolean, limit: number) => {
      const s = new Solver(this, this.random);
      s.slow = slow;
      s.limit = this.many ? 0 : limit;
      const t = solve(s);
      this.looks += s.looks;
      if (!s.over) s.verdict();
      return t;
    };
    const fast = one(false, LOOKS);
    if (fast.s.over || !fast.s.problems.length || !fast.s.derived.length) return fast;
    const full = one(true, Math.min(LOOKS, LOOKS / 10 + 4 * fast.s.looks));
    // Read in place, a call with an error inside may seem to have no end.
    const deep = (s: Solver) => s.problems.some(p => p.code === 'endless');
    return full.s.over || !full.s.problems.length || deep(full.s) && !deep(fast.s) ? fast : full;
  }
  first(group: string[]): void {
    const slots = this.slots(group);
    const { s, c, decided } = this.careful(s => {
      const c = this.header(s, group), bodies = this.random ? this.random.shuffle([...group]) : group;
      slots.forEach((x, i) => { if (x.kind === 'type') s.names.push({ fn: x.fn, name: x.name, c: c[i] }); });
      bodies.forEach(n => this.body(s, n, group, slots, c));
      const decided = c.filter((_, i) => slots[i].kind !== 'result' || this.fns.get(slots[i].fn)!.result);
      this.solved(s, decided);
      return { s, c, decided };
    });
    const found: Problem[] = [];
    if (s.over) found.push(...group.map(n => ({ code: 'limit', text: `the types of ${n} need more than the allowed number of steps`, at: { node: this.fns.get(n)!.id, trail: [] }, causes: [] })));
    else {
      s.fixed(fn => this.fns.get(fn)!.id);
      s.undecided(decided);
      found.push(...s.problems);
    }
    if (!found.length) found.push(...group.flatMap(n => this.uncalled(s, n, slots, c)));
    found.forEach(p => this.report(p));
    if (found.length || group.some(n => this.bad.has(n))) group.forEach(n => this.bad.add(n));
    for (const n of group) {
      this.infos.set(n, this.info(s, n, slots, c));
      if (this.fns.get(n)!.broken) this.later.push(() => this.loose(n));
      else if (found.length && !s.over) this.later.push(() => this.uncalled(s, n, slots, c));
    }
  }
  info(s: Solver, name: string, slots: Slot[], c: number[]): FnInfo {
    const { start, count } = this.own(name, slots), mine = c.slice(start, start + count), fn = this.fns.get(name)!, bad = this.bad.has(name), alone = this.alone.has(name);
    const names = this.names(s, name, slots, c), header = [...mine.slice(0, fn.params.length), mine.at(-1)!];
    const questions = s.over ? [] : this.belonging(s, mine);
    return {
      fn, bad, header: alone, closed: !bad && mine.every(x => !s.vars(x).size),
      ...describe(s, questions, names, header, [...fn.params.map(p => p.id), fn.id], mine), places: placesOf(s, names, name),
      summary: bad || alone ? this.headerOnly(name) : this.export(s, name, slots, c, questions),
    };
  }
  /** The names that people see for the open types of a function: its own `<T>`, and T1, T2 for the others. */
  names(s: Solver, name: string, slots: Slot[], c: number[]): Map<number, string> {
    const { start, count } = this.own(name, slots), mine = c.slice(start, start + count), fn = this.fns.get(name)!, names = new Map<number, string>();
    fn.types.forEach((t, i) => {
      const r = s.root(mine[fn.params.length + i]);
      if (s.head(r) === null && !names.has(r)) names.set(r, t);
    });
    const questions = s.over ? [] : this.belonging(s, mine);
    label(s, names, [...mine.slice(0, fn.params.length), mine.at(-1)!, ...questions.flatMap(q => q.c)], mine, new Set(fn.types));
    return names;
  }
  /**
   * Reads each lambda of a function once by itself, so that one that is never called is checked too. What it copies from a lambda
   * around it is open then. If the function makes it with a type name `<T>` in such a place, it is read with that too.
   */
  uncalled(s: Solver, name: string, slots: Slot[], c: number[], loose = false): Problem[] {
    const out: Problem[] = [], fn = this.fns.get(name)!, { start } = this.own(name, slots);
    if (fn.broken && !loose) return out;
    const lambdas: Lambda[] = [];
    walkBody(fn.body, () => { }, e => { if (e.k === 'lambda') lambdas.push(e); });
    if (!lambdas.length) return out;
    const names = lambdas.every(l => this.described.has(l.id)) ? new Map<number, string>() : this.names(s, name, slots, c), taken = new Set([...fn.types, ...names.values()]), seen = new Map<string, string>();
    const local = new Map(s.places.filter(p => p.name).map(p => [p.id, p.c])), made = new Map<string, Map<string, number[]>>();
    if (s.names.length) s.parent.forEach((p, x) => {
      const head = p === x ? s.head(x) : null, inside = head?.startsWith('lambda:') ? s.inside(x) : [];
      if (!inside.some(i => s.named(i))) return;
      const all = made.get(head!.slice(7)) ?? new Map<string, number[]>();
      made.set(head!.slice(7), all.set(inside.map(i => s.root(i)).join(), inside));
    });
    const read = (e: Lambda, given?: number[]): Problem[] => {
      const t = new Solver(this, this.random), open: number[] = [], here = new Map<number, number>(), copied: [number, string][] = [];
      t.limit = LOOKS / 10;
      const take = (x: number, node: string): number => {
        const r = s.root(x), old = here.get(r), h = s.head(r);
        if (old !== undefined) return old;
        const c = h === null ? t.fresh() : t.known(h, [], { node, trail: [] });
        here.set(r, c);
        if (h === null) open.push(c);
        else t.heads[c].get(h)!.of = s.inside(r).map(i => take(i, node));
        return c;
      };
      const inside = given?.map((x, i) => take(x, e.copies[i]?.key ?? fn.id)) ?? e.copies.map(l => {
        if (local.has(l.key)) return take(local.get(l.key)!, l.key);
        open.push(t.fresh());
        if (seen.has(l.key)) copied.push([open.at(-1)!, seen.get(l.key)!]);
        return open.at(-1)!;
      });
      if (!given) {
        inside.push(...e.types.map(n => take(c[start + fn.params.length + fn.types.indexOf(n)], fn.id)));
        if (this.loops(this.group(name).names) && this.group(name).names.some(n => e.calls.has(n))) inside.push(...c.map(x => take(x, fn.id)));
      }
      const pins = Array.from({ length: e.pins }, () => t.fresh()), r = t.fresh();
      for (const n of s.names) if (s.head(n.c) === null && here.has(s.root(n.c))) t.names.push({ ...n, c: here.get(s.root(n.c))! });
      this.lambdaBody(t, e, inside, pins, r);
      this.solved(t, [...open, ...pins, r]);
      if (!given && !this.described.has(e.id)) {
        const known = new Map([...copied, ...[...names].flatMap(([x, n]) => here.has(x) ? [[here.get(x)!, n] as [number, string]] : [])].filter(([x]) => t.head(x) === null).map(([x, n]) => [t.root(x), n]));
        const mine = [...pins, r], questions = t.over ? [] : this.belonging(t, mine);
        label(t, known, [...mine, ...questions.flatMap(q => q.c)], mine, taken);
        const info = { lambda: e, ...describe(t, questions, known, mine, [...pins.map((_, i) => e.params?.[i].id ?? e.id), e.id], mine), places: placesOf(t, known, name) };
        this.described.set(e.id, info);
        info.places.forEach(p => { if (p.name) seen.set(p.node, p.type); });
      }
      if (t.over) return [];
      t.verdict();
      if (!t.problems.length) t.fixed(() => e.id);
      return t.problems;
    };
    lambdas.forEach(e => {
      const found = read(e);
      out.push(...found.length ? found : [...made.get(e.id)?.values() ?? []].flatMap(inside => read(e, inside)));
    });
    return out;
  }

  /** Types for a function with lines that could not be read. */
  loose(name: string): void {
    const s = new Solver(this, this.random), slots = this.slots([name]), c = this.header(s, [name]);
    s.limit = LOOKS / 10;
    this.body(s, name, [name], slots, c, true);
    this.solved(s, c);
    if (s.over) return;
    s.verdict();
    const info = this.infos.get(name)!, found = this.info(s, name, slots, c);
    Object.assign(info, { params: found.params, result: found.result, needs: found.needs, open: found.open, places: found.places });
    this.uncalled(s, name, slots, c, true);
  }
  /** What only people look at. It must not change what was found, so the counts of the limits are put back. */
  forView(): void {
    if (this.many) return;
    const { work } = this;
    this.later.forEach(f => {
      this.many = false;
      this.work = 0;
      f();
    });
    this.work = work;
    this.many = false;
  }

  // Second pass

  /** A function that calls, on any way, one with an error. Its instances give types and no errors. */
  touched(fn: string): boolean {
    if (!this.reaches) {
      const by = new Map<string, string[]>(), todo = [...this.bad];
      for (const f of this.fns.values()) for (const m of f.mentions) by.get(m)?.push(f.name) ?? by.set(m, [f.name]);
      this.reaches = new Set();
      for (let x = todo.pop(); x !== undefined; x = todo.pop()) if (!this.reaches.has(x)) {
        this.reaches.add(x);
        todo.push(...by.get(x) ?? []);
      }
    }
    return this.reaches.has(fn);
  }
  instance(want: { fn: Fn | null; lambda: Lambda | null; binding: Type[]; inside: Type[]; args: Type[]; result: Type }, nesting: number): Instance {
    const key = want.fn ? makeType(`fn:${want.fn.name}`, want.binding).key
      : makeType(`lambda:${want.lambda!.id}`, want.inside).key + `(${want.args.map(t => t.key).join()})${want.result.key}`;
    let i = this.instances.get(key);
    if (!i) this.instances.set(key, i = { ...want, key, no: 0, types: new Map(), calls: new Map(), problems: [], nesting });
    return i;
  }
  second(): void {
    this.late = true;
    const roots = [...this.infos.values()].filter(i => i.closed).map(i => {
      const b = i.summary.binding.map(n => this.nodeType(i.summary, n));
      return this.fnInstance(i.fn, b, 0);
    });
    let level = this.random ? this.random.shuffle(roots) : roots, deeper: Instance[] = [];
    const seen = new Set<Instance>(level);
    while (level.length) {
      const i = level.pop()!;
      if (i.nesting > NESTED) i.problems.push({ code: 'endless', text: `more than ${NESTED} instances inside each other`, at: { node: i.fn!.id, trail: [] }, causes: [] });
      else if (!i.fn || !this.bad.has(i.fn.name)) this.solve(i);
      for (const [node, t] of i.calls) if (!t.print) {
        this.parents.set(t.to, [...this.parents.get(t.to) ?? [], [i, node]]);
        if (seen.has(t.to)) continue;
        seen.add(t.to);
        (t.to.nesting > i.nesting ? deeper : level).push(t.to);
      }
      if (this.instances.size > INSTANCES) {
        const at = this.unit.fns.find(f => f.name === 'main') ?? this.unit.fns[0];
        this.report({ code: 'limit', text: `more than ${INSTANCES} instances`, at: { node: at.id, trail: [] }, causes: [] });
        this.instances.clear();
        return;
      }
      if (!level.length) [level, deeper] = [deeper, []];
    }
    for (const [key, i] of this.instances) {
      if (i.problems.length) this.uses(i);
      if (i.fn && this.bad.has(i.fn.name)) this.instances.delete(key);
    }
    const byOwner = new Map<string, Instance[]>();
    for (const i of this.instances.values()) {
      const id = i.fn?.id ?? i.lambda!.id;
      byOwner.get(id)?.push(i) ?? byOwner.set(id, [i]);
    }
    for (const l of byOwner.values()) l.sort((a, b) => a.key < b.key ? -1 : 1).forEach((i, n) => { i.no = n + 1; });
  }
  nodeType(s: Summary, n: number, known = new Map<number, Type>()): Type {
    if (!known.has(n)) known.set(n, s.nodes[n].head ? makeType(s.nodes[n].head!, s.nodes[n].of.map(o => this.nodeType(s, o, known))) : OPEN);
    return known.get(n)!;
  }
  fnInstance(fn: Fn, binding: Type[], nesting: number): Instance {
    const { slots } = this.group(fn.name), { start, count } = this.own(fn.name, slots);
    return this.instance({ fn, lambda: null, binding, inside: [], args: binding.slice(start, start + fn.params.length), result: binding[start + count - 1] }, nesting);
  }
  solve(i: Instance): void {
    const { s, c } = this.careful(s => ({ s, c: this.read(s, i) }));
    if (s.over) {
      i.problems.push({ code: 'limit', text: 'the types of this use need more than the allowed number of steps', at: { node: i.fn?.id ?? i.lambda!.id, trail: [] }, causes: [] });
      return;
    }
    s.undecided([]);
    i.problems = s.problems;
    if (!i.problems.length && i.fn && !this.infos.get(i.fn.name)!.closed) i.problems.push(...this.uncalled(s, i.fn.name, this.group(i.fn.name).slots, c));
    if (this.touched(i.fn?.name ?? i.lambda!.owner)) i.problems = [];
    if (i.problems.length) return;
    for (const p of s.places) i.types.set(p.id, s.type(p.c));
    for (const [id, f] of s.calls) i.calls.set(id, this.target(s, f.head, f.c, f.args, f.result, i.nesting));
  }
  read(s: Solver, i: Instance): number[] {
    let c: number[] = [];
    if (i.fn) {
      const { names, slots } = this.group(i.fn.name);
      c = this.header(s, names);
      i.binding.forEach((t, n) => {
        const f = this.fns.get(slots[n].fn)!, p = f.params.find(p => slots[n].kind === 'param' && p.name === slots[n].name);
        s.join(c[n], s.given(t, (p ?? f).id));
      });
      this.body(s, i.fn.name, names, slots, c);
    } else {
      const l = i.lambda!, inside = i.inside.map((t, n) => s.given(t, l.copies[n]?.key ?? l.id)), pins = i.args.map(t => s.given(t, l.id));
      this.lambdaBody(s, l, inside, pins, s.given(i.result, l.id));
    }
    this.solved(s, []);
    return c;
  }
  target(s: Solver, head: string, c: number[], args: number[], result: number, nesting: number): Target {
    const types = (x: number[]) => x.map(y => s.type(y));
    if (head === 'print') return { print: true };
    if (head.startsWith('lambda:'))
      return { print: false, to: this.instance({ fn: null, lambda: this.lambda(head.slice(7)), binding: [], inside: types(c), args: types(args), result: s.type(result) }, nesting) };
    const name = head.slice(3);
    return { print: false, to: this.fnInstance(this.fns.get(name)!, types(c), nesting + (this.alone.has(name) ? 1 : 0)) };
  }
  /** Reports the problems of an instance at every call in a closed function that leads to it. */
  uses(bad: Instance): void {
    const closed = (i: Instance) => !!i.fn && this.infos.get(i.fn.name)!.closed;
    if (closed(bad)) return bad.problems.forEach(p => this.report(p));
    const smaller = (a: string[], b: string[]) => compareAt({ node: '#0', trail: a }, { node: '#0', trail: b }) < 0;
    const seen = new Set<Instance>([bad]), entries = new Map<string, string[]>();
    let level = new Map<Instance, string[]>([[bad, []]]);
    while (level.size) {
      const next = new Map<Instance, string[]>();
      for (const [i, path] of level) for (const [p, node] of this.parents.get(i) ?? []) {
        const trail = [node, ...path];
        if (closed(p)) {
          const old = entries.get(node);
          if (!old || smaller(trail, old)) entries.set(node, trail);
        } else if (!seen.has(p) && (!next.has(p) || smaller(trail, next.get(p)!))) next.set(p, trail);
      }
      for (const i of next.keys()) seen.add(i);
      level = next;
    }
    for (const trail of entries.values()) for (const p of bad.problems) {
      if (p.code === 'endless') this.report({ ...p, at: { node: trail[0], trail: [] } });
      else this.report(p, trail);
    }
  }

  run(): Checked {
    let stopped = false;
    try {
      this.order().forEach(g => this.first(g));
      this.second();
      this.forView();
    } catch (e) {
      if (!(e instanceof OutOfTime)) throw e;
      stopped = true;
      this.until = Infinity;
      this.instances.clear();
      this.current = null;
      for (const f of this.fns.values()) if (!this.infos.get(f.name)?.result) this.infos.set(f.name, this.unknown(f));
    }
    if (this.many) {
      const at = this.unit.fns.find(f => f.name === 'main') ?? this.unit.fns[0];
      this.errors = [];
      this.instances.clear();
      this.report({ code: 'limit', text: `finding the types takes too much work: more than ${CALLS} different calls, or more than ${WORK} steps for them`, at: { node: at.id, trail: [] }, causes: [] });
    }
    const key = (e: CheckError, trail: string[]) => `${e.code} ${e.node} ${trail.join('>')}`, said = new Set(this.errors.map(e => key(e, e.trail)));
    /** The same error on the way to this one, as in a lambda that calls itself. */
    const nearer = (e: CheckError) => e.trail.some((_, i) => said.has(key(e, e.trail.slice(0, i))));
    const all = this.errors.filter(e => !nearer(e)).sort((a, b) => a.line - b.line || a.column - b.column || a.trail.length - b.trail.length
      || compareAt({ node: '#0', trail: a.trail }, { node: '#0', trail: b.trail }) || compareText(a.text, b.text) || compareText(a.causes.join(), b.causes.join()));
    // The same words for the same place and the same use are said once, for the shortest way there.
    const words = (e: CheckError) => JSON.stringify([e.code, e.node, e.line, e.column, e.trail[0], e.text]), once = new Set<string>();
    const errors = all.filter(e => !once.has(words(e)) && once.add(words(e)));
    const instances = [...this.instances.values()].sort((a, b) => compareNodes(a.fn?.id ?? a.lambda!.id, b.fn?.id ?? b.lambda!.id) || a.no - b.no);
    const functions = [...new Set(this.unit.fns.map(f => f.name))].map(n => this.infos.get(n)!);
    const lambdas = [...this.described.values()].sort((a, b) => compareNodes(a.lambda.id, b.lambda.id));
    return { unit: this.unit, places: this.places, functions, lambdas, instances, errors, stopped, main: instances.find(i => i.fn?.name === 'main') ?? null, looks: this.looks + this.work };
  }
}

/** Names for the open classes in `from`, in this order. A number that a use has no part in needs none. */
function label(s: Solver, names: Map<number, string>, from: number[], mine: number[], taken: Set<string>): void {
  let next = 1;
  for (const x of from) for (const v of s.vars(x)) if (!names.has(v) && (!s.numbers[v].size || mine.some(m => s.vars(m).has(v)))) {
    while (taken.has(`T${next}`)) next++;
    taken.add(`T${next}`);
    names.set(v, `T${next}`);
  }
}
/**
 * A type for people. Two lambdas have two names here, their places. A place where two types met has the type that is `written` there,
 * or else both and a question mark, `float or int?`.
 */
function shown(s: Solver, c: number, names: Map<number, string>, written?: TypeText): string {
  const all = s.types(c);
  if (all.length > 1) return written ? writtenText(written) : `${all.join(' or ')}?`;
  if (!all.length && s.lost(c)) return written ? writtenText(written) : '?';
  return s.head(c)?.startsWith('lambda:') ? `lambda ${s.head(c)!.slice(7)}` : s.show(c, names);
}

function placesOf(s: Solver, names: Map<number, string>, fn: string): Typed[] {
  return s.places.filter(p => p.id.startsWith(fn + '#')).sort((a, b) => compareNodes(a.id, b.id)).map(p => ({ node: p.id, name: p.name, type: shown(s, p.c, names, s.world.typed(p.id)) }));
}
/** What people read about a header: `header` are its parameters and its result, `ports` their places. */
function describe(s: Solver, questions: Question[], names: Map<number, string>, header: number[], ports: string[], mine: number[]): { params: string[]; result: string; needs: Need[]; open: Open[] } {
  const types = header.map((x, i) => shown(s, x, names, s.world.typed(ports[i]))), at = new Map<number, Set<number>>();
  header.forEach((x, i) => {
    s.world.tick();
    const port = ports.indexOf(ports[i]);
    s.vars(x).forEach(v => { at.get(v)?.add(port) ?? at.set(v, new Set([port])); });
  });
  const near = (q: Question) => {
    s.world.tick();
    return [...new Set(q.c.flatMap(c => [...s.vars(c)].flatMap(v => [...at.get(v) ?? []])))].sort((a, b) => a - b).map(i => ports[i]);
  };
  return { params: types.slice(0, -1), result: types.at(-1)!, needs: s.over ? [] : needsOf(s, questions, names, mine, near), open: s.over ? [] : openOf(s, questions, names) };
}

/** Kinds of types, one bit each. */
const W = 1, F = 2, B = 4, O = 8, CALLED = 16, NUMBER = W | F, ALL = 31;
const FITS: Record<number, string> = {
  0: 'nothing', [ALL]: 'any type', [NUMBER | B | O]: 'number, bool or option', [NUMBER | O]: 'number or option', [F | O]: 'fraction or option', [B | O]: 'bool or option', [NUMBER | B]: 'number or bool',
  [NUMBER]: 'number', [W]: 'whole number', [F]: 'fraction', [B]: 'bool', [O]: 'option', [CALLED]: 'function',
};
/** The needs as one word for each open type. It never leaves out a type that fits. */
function openOf(s: Solver, questions: Question[], names: Map<number, string>): Open[] {
  const most = new Map<number, number>(), only = (c: number, kinds: number) => { most.set(s.root(c), (most.get(s.root(c)) ?? ALL) & kinds); };
  const written = (c: number) => s.exacts(s.root(c)).some(n => n.value.point || n.value.d !== 1n) ? F : s.hasNumber(c) || isNumber(s.head(c) ?? '') ? NUMBER : ALL;
  const beside = (kinds: number) => kinds === ALL ? NUMBER | B | O : kinds | O;
  for (const q of questions) {
    if (q.k === 'arith') q.c.forEach(c => only(c, q.op === '/' ? F : q.op === 'div' || q.op === '%' ? W : NUMBER));
    else if (q.k === 'compare') q.c.forEach((c, i) => only(c, q.op !== '==' && q.op !== '!=' ? NUMBER : beside(written(q.c[1 - i]))));
    else if (q.k === 'whole') only(q.c[0], W);
    else if (q.k === 'convert') q.c.forEach(c => only(c, NUMBER));
    else if (q.k === 'print' || q.k === 'plain') only(q.c[0], NUMBER | B);
    else if (q.k === 'call') only(q.c[0], CALLED);
  }
  return [...names].filter(([c]) => s.root(c) === c && s.head(c) === null).map(([c, name]) => {
    if (s.numbers[c].size) only(c, written(c));
    const kinds = most.get(c) ?? ALL;
    return { name, fits: FITS[kinds] ?? 'nothing' };
  });
}

/**
 * The questions of a function as text. A call says what it gives if something else speaks of that too. Then the numbers that a
 * named type has to hold and that no text shows yet.
 */
function needsOf(s: Solver, questions: Question[], names: Map<number, string>, header: number[], near: (q: Question) => string[]): Need[] {
  const show = (c: number) => s.show(c, names), out = new Map<string, Need>(), result = (q: Question) => s.root(q.c.at(-1)!);
  const calls = new Map<number, Question[]>(), prints = new Map<number, Question>(), seen = new Set(header.map(c => s.root(c)));
  for (const q of questions) {
    if (q.k === 'call') calls.get(result(q))?.push(q) ?? calls.set(result(q), [q]);
    else if (q.k === 'print') prints.set(result(q), q);
    if (q.k !== 'value' && q.k !== 'print') (q.k === 'call' ? q.c.slice(0, -1) : q.c).forEach(c => seen.add(s.root(c)));
  }
  const said = new Set<string>(), operand = (q: Question, i: number) => {
    const e = q.written?.[i];
    if (e) said.add(`${s.root(q.c[i])} ${showExact(e.exact!)}`);
    return e ? exprText(e) : show(q.c[i]);
  };
  const callText = (q: Question) => `${show(q.c[0])}(${q.c.slice(1, -1).map(show).join(', ')})`;
  const alone = (r: number) => calls.get(r)?.length === 1 && !seen.has(r);
  for (const q of questions) {
    const [a, b] = q.c, r = result(q), numbers = (q.written ?? []).flatMap(e => e ? [showExact(e.exact!)] : []);
    let text = '';
    if (q.k === 'arith') text = q.op === '-x' ? `-${show(a)}` : `${operand(q, 0)} ${q.op} ${operand(q, 1)}`;
    else if (q.k === 'compare') text = `${operand(q, 0)} ${q.op} ${operand(q, 1)}`;
    else if (q.k === 'whole') text = `${show(a)} is a whole number`;
    else if (q.k === 'plain') text = `option<${show(a)}>`;
    else if (q.k === 'convert') text = `to<${show(b)}>(${show(a)})`;
    else if (q.k === 'print') text = `print(${alone(r) ? callText(calls.get(r)![0]) : show(a)})`;
    else if (q.k === 'header') text = `${q.op}(${q.c.map(show).join(', ')})`;
    else if (q.k === 'call') text = alone(r) ? prints.has(r) ? '' : callText(q) + (s.head(r) ? ` gives ${show(r)}` : '') : `${callText(q)} gives ${show(r)}`;
    else if (!seen.has(r) && !calls.has(r)) text = `${show(a)} is a value`;
    if (text && !out.has(text)) out.set(text, { text, node: q.at.node, trail: q.at.trail, numbers, ports: near(q) });
  }
  for (const [c, name] of names) if (s.head(c) === null) for (const n of s.exacts(c).sort((a, b) => compareAt(a.at, b.at))) {
    const value = showExact(n.value), text = `${name} holds ${value}`;
    if (!said.has(`${c} ${value}`) && !out.has(text)) out.set(text, { text, node: n.at.node, trail: n.at.trail, numbers: [value], ports: near({ c: [c] } as Question) });
  }
  return [...out.values()];
}

export const typeText = (t: Type): string => typeName(t.head, t.of.map(typeText));

/** `milliseconds`: stop after about so long, with `stopped` set in the answer. `seed` shuffles inner orders, for tests. */
export function check(unit: Unit, options: Options = {}): Checked {
  return new Checker(unit, options).run();
}
