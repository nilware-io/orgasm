/**
 * Properties of the checker on random programs. Each function takes a range of seeds and returns
 * counts and the first failures. `node tests/properties.ts <name> <from> <count>` runs one of them.
 *
 *   order     other orders of functions, and other inner orders, give the same report
 *   needs     what a function is said to need agrees with its body, read with real types written in
 *   search    small programs without functions: the checker against a search through all types
 *   damage    a correct program with one thing broken is refused, at the broken line and only there
 *   loosen    a conversion taken away from a correct program: refused, or right by the verifier
 *   rings     lambdas or functions that all get each other: another order of their lines and other names give the same types and
 *             results, a program is accepted if each of its uses alone is, and only then;
 *             and the same report in every inner order
 *   moves     a number that moves to a `let`, a `var`, a parameter or a line of its own keeps its result, or it is an error
 *   typing    a text with a random edit always has a report; its nodes, wires and trees fit together; functions that have nothing to
 *             do with the edit stay as they were; and an edit that cannot change a type is reported as none
 *   passes    a lambda has the same types where its caller reads it and as an instance of its own, with and
 *             without the shortcut for calls, and no type of an accepted program is open
 */
import { pathToFileURL } from 'node:url';
import { parse } from '../src/syntax.ts';
import { check, Checker, typeText, type Checked, type Instance } from '../src/check.ts';
import { report, type Tree } from '../src/report.ts';
import { changes } from '../src/changes.ts';
import { fits, isFraction, isNumber, isWhole, readNumber } from '../src/number.ts';
import { Random, Solver } from '../src/solve.ts';
import { format } from '../src/print.ts';
import { rounds, typed, wild, NUMBERS } from './random.ts';
import { nested, passed, ring, ringText } from './closures.ts';
import { run, Unfinished } from '../src/run.ts';
import { verify } from './verify.ts';
import { HEAD } from './helpers.ts';

export interface Tally { counts: Record<string, number>; failures: string[] }

function tally() {
  const counts: Record<string, number> = {}, failures: string[] = [];
  return {
    counts, failures,
    add(name: string, n = 1) { counts[name] = (counts[name] ?? 0) + n; },
    fail(text: string) {
      this.add('FAILED');
      if (failures.length < 5) failures.push(text);
    },
  };
}

/** The report without lines and columns, and without the order of the file. */
export function content(c: Checked): string {
  const r = report(c), text = (x: unknown) => JSON.stringify(x, (k, v) => k === 'line' || k === 'column' ? undefined : v);
  return JSON.stringify([r.functions.map(text).sort(), r.lambdas.map(text).sort(), r.errors.map(text).sort()], null, 1);
}

export function order(from: number, count: number, shuffles = 20): Tally {
  const t = tally();
  for (let seed = from; seed < from + count; seed++) for (const text of [wild(seed), rounds(seed), ...seed % 4 ? [] : [typed(seed).text, passed(seed).text, nested(seed)]]) {
    const first = check(parse(text)), want = content(first);
    t.add('programs');
    t.add('functions', first.functions.length);
    t.add('functions accepted', first.functions.filter(f => !f.bad).length);
    t.add('programs accepted', first.errors.length ? 0 : 1);
    t.add('errors', first.errors.length);
    t.add('most looks', Math.max(0, first.looks - (t.counts['most looks'] ?? 0)));
    if (first.looks > 300_000) t.fail(`seed ${seed}: ${first.looks} looks\n${text}`);
    for (let i = 1; i <= shuffles; i++) {
      const unit = parse(text);
      new Random(seed * 100 + i).shuffle(unit.fns);
      t.add('shuffles');
      if (content(check(unit, { seed: i })) === want) continue;
      t.fail(`seed ${seed}, shuffle ${i}\n${text}`);
      break;
    }
  }
  return t;
}

export function needs(from: number, count: number, tries = 6): Tally {
  const t = tally();
  for (let seed = from; seed < from + count; seed++) {
    const text = seed % 8 === 7 ? passed(seed).text : seed % 3 ? wild(seed) : typed(seed).text, base = check(parse(text)), r = new Random(seed);
    for (const info of base.functions) {
      const g = info.fn;
      if (info.bad || info.closed || g.name === 'main') continue;
      const below = reached(base, g.name);
      if (base.functions.some(f => f.bad && below.has(f.fn.name))) {
        t.add('left out, they call a refused function');
        continue;
      }
      t.add('generic functions');
      for (let i = 0; i < tries; i++) {
        const real = () => r.int(5) ? NUMBERS[r.int(10)] : r.int(2) ? 'bool' : `option<${NUMBERS[r.int(10)]}>`;
        const all = real(), names = new Map(g.types.map(n => [n, r.int(3) ? all : real()]));
        const args = g.params.map(p => p.type ? names.get(p.type.name) ?? format({ name: 'x', errors: [], fns: [{ ...g, params: [{ ...p, name: 'q' }], body: [] }] }).match(/\((.*) q\)/)![1] : r.int(3) ? all : real());
        const use = `\nfn probe(${args.map((a, n) => `${a} a${n}`).join(', ')})\n  do ${g.name}(${args.map((_, n) => `a${n}`).join(', ')})\n`;
        const result = (c: Checked) => {
          const call = [...c.instances.find(x => x.fn?.name === 'probe')?.calls.values() ?? []][0];
          return !call || call.print || c.errors.some(e => /^probe#/.test(e.trail[0] ?? e.node)) ? 'refused' : typeText(call.to.result);
        };
        const probe = check(parse(text + use)), list = result(probe), mine = probe.errors.filter(e => /^probe#/.test(e.trail[0] ?? e.node));

        const unit = parse(text), f = unit.fns.find(x => x.name === g.name)!;
        const write = (name: string) => parse(`${HEAD}fn x(${name} a)\n  do 1\n`).fns[0].params[0].type!;
        f.params.forEach((p, n) => { p.type = { ...write(args[n]), id: p.id, line: p.line, column: p.column }; });
        const open = f.types.filter(n => !g.params.some(p => p.type?.name === n));
        if (open.length) continue;
        const source = format(unit);
        const specialised = [...names].reduce((s, [n, v]) => s.replace(new RegExp(`\\b${n}\\b`, 'g'), v), source)
          .replace(new RegExp(`(fn [^\\n]*\\b${g.name})<[^\\n]*?>\\(`), '$1(');
        const body = check(parse(specialised + use));
        if (body.unit.errors.length) throw new Error(`${specialised}\n${body.unit.errors[0].text}`);
        const own = body.errors.some(e => (e.trail[0] ?? e.node).startsWith(g.name + '#'));
        const direct = own || body.functions.find(x => x.fn.name === g.name)!.bad ? 'refused' : result(body);
        t.add('comparisons');
        if (list !== 'refused') g.params.forEach((_, n) => {
          const fits = info.open.find(o => o.name === info.params[n])?.fits, kind = args[n].startsWith('option') ? 'option' : args[n] === 'bool' ? 'bool' : isWhole(args[n]) ? 'whole number' : 'fraction';
          if (fits && fits !== 'any type' && !fits.includes(kind) && !(fits.includes('number') && !fits.includes('whole') && isNumber(args[n]))) t.fail(`seed ${seed}: ${g.name}(${args.join(', ')}) is accepted, but ${info.params[n]} is said to be: ${fits}\n${text}`);
          if (fits) t.add(fits === 'any type' ? 'kinds of open types: any' : 'kinds of open types: fewer');
        });
        if ([g.name, ...below].some(n => reached(base, n).has(n))) t.add('in or above a function that calls itself');
        if (list !== 'refused') t.add('of these possible');
        const numbers = mine.filter(e => e.code === 'no-fit' && !e.node.startsWith('probe#'));
        const called = mine.length && mine.every(e => e.late) || numbers.length ? withoutUncalled(() => check(parse(text + use))).errors.filter(e => /^probe#/.test(e.trail[0] ?? e.node)) : [];
        if (mine.length && mine.every(e => e.late)) {
          const headers = base.functions.filter(f => f.header).map(f => f.fn.name + '#');
          if (!called.length) t.add('not in the list, lambda that is never called');
          else if (called.every(e => [e.node, ...e.trail].some(n => headers.some(h => n.startsWith(h))))) t.add('not in the list, whole header');
          else t.fail(`seed ${seed}: ${g.name}(${args.join(', ')}) not in the list: ${called[0].text}\n${text}`);
        }
        for (const e of numbers) if (called.some(x => x.node === e.node && x.text === e.text)) {
          const value = e.text.split(' ')[0];
          t.add('refused for a number');
          if (!info.needs.some(n => n.numbers.includes(value) || n.text.split(/[^\w.+/-]+/).includes(value))) t.fail(`seed ${seed}: ${g.name}(${args.join(', ')}) is refused for ${value}, not in ${info.needs.map(n => n.text).join('; ')}\n${text}`);
        }
        if (list !== direct) t.fail(`seed ${seed}: ${g.name}(${args.join(', ')}) needs ${info.needs.map(n => n.text).join('; ')}\n  list: ${list}\n  body: ${direct} ${body.errors[0]?.text ?? ''}\n${text}`);
      }
    }
  }
  return t;
}

/** Runs with the rule about lambdas that are never called switched off, to see what only it refuses. */
function withoutUncalled<T>(run: () => T): T {
  const rule = Checker.prototype.uncalled;
  Checker.prototype.uncalled = () => [];
  try {
    return run();
  } finally {
    Checker.prototype.uncalled = rule;
  }
}

function reached(c: Checked, name: string): Set<string> {
  const next = (n: string) => [...c.unit.fns.find(f => f.name === n)?.mentions ?? []];
  const seen = new Set<string>(), todo = next(name);
  while (todo.length) {
    const x = todo.pop()!;
    if (!seen.has(x)) {
      seen.add(x);
      todo.push(...next(x));
    }
  }
  return seen;
}

const FEW = ['u8', 's32', 'f32', 'bool'];

/** A line of `search`: its text, and whether it holds for given types of the names. */
interface Line { text: string; holds: (types: string[]) => boolean }

export function search(from: number, count: number): Tally {
  const t = tally();
  for (let seed = from; seed < from + count; seed++) {
    const r = new Random(seed), pick = <T,>(a: T[]) => a[r.int(a.length)], n = 2 + r.int(3);
    type Text = { text: string; types: (v: string[]) => string[] };
    const expr = (vars: number, d: number): Text => {
      const q = r.int(9);
      if (vars && (q < 3 || d === 0 && q < 6)) {
        const i = r.int(vars);
        return { text: `v${i}`, types: v => [v[i]] };
      }
      if (d === 0 || q < 5) {
        if (r.int(7) === 0) return { text: 'true', types: () => ['bool'] };
        const text = pick(['1', '7', '200', '300', '2.5', '3.0']), x = readNumber(text) as Exclude<ReturnType<typeof readNumber>, string>;
        const types = FEW.filter(f => fits(x, f));
        return { text, types: () => types };
      }
      const a = expr(vars, d - 1), b = expr(vars, d - 1), op = pick(['+', '*', '%', 'div', '/', '<', '==', '?']);
      const plain = (e: Text) => /^[\d.]+$/.test(e.text) || e.text.startsWith('(#');
      if (plain(a) && plain(b) && !['<', '==', '?'].includes(op)) return a;
      const both = (v: string[]) => {
        const x = b.types(v);
        return a.types(v).filter(k => x.includes(k));
      };
      if (op === '?') return { text: `(true ? ${a.text} : ${b.text})`, types: both };
      const text = `(${a.text} ${op} ${b.text})`;
      if (op === '<') return { text, types: v => both(v).some(isNumber) ? ['bool'] : [] };
      if (op === '==') return { text, types: v => both(v).length ? ['bool'] : [] };
      return { text, types: v => both(v).filter(op === '/' ? isFraction : op === '%' || op === 'div' ? isWhole : isNumber) };
    };
    const lines: Line[] = [];
    for (let i = 0; i < n; i++) {
      const e = expr(i, 2), type = r.int(4) ? '' : pick(FEW);
      lines.push({ text: `var ${type ? type + ' ' : ''}v${i} = ${e.text}`, holds: v => (!type || v[i] === type) && e.types(v).includes(v[i]) });
    }
    for (let k = r.int(4); k > 0; k--) {
      const i = r.int(n), e = expr(n, 1);
      lines.push({ text: `v${i} = ${e.text}`, holds: v => e.types(v).includes(v[i]) });
    }
    const right: string[] = [];
    for (let code = 0; code < FEW.length ** n; code++) {
      const v = Array.from({ length: n }, (_, i) => FEW[Math.floor(code / FEW.length ** i) % FEW.length]);
      if (lines.every(l => l.holds(v))) right.push(v.join());
    }
    const text = `${HEAD}fn main()\n${lines.map(l => `  ${l.text}\n`).join('')}`, c = check(parse(text));
    const main = c.main;
    const found = c.errors.length || !main ? null : [...main.types].filter(([id]) => (c.places.get(id) as { k?: string }).k === 'var').map(([, x]) => x.key).join();
    t.add('programs');
    t.add(right.length === 0 ? 'no types fit' : right.length === 1 ? 'one choice fits' : 'several choices fit');
    if (found === null ? right.length > 0 : !right.includes(found)) t.fail(`seed ${seed}: found ${found ?? c.errors[0].text}, right: ${right.join(' | ') || 'none'}\n${text}`);
  }
  return t;
}

/** Lines that cannot be right after `v` of type `t`, with the error they must give. */
function breaks(v: string, t: string, r: Random): [string, string][] {
  const other = NUMBERS.filter(n => n !== t)[r.int(9)], out: [string, string][] = [];
  out.push([`let ${other} zz = ${v}`, 'two-types'], [`do ${v}(1)`, 'not-possible'], ['let zz = none', 'undecided'], [`do print(${v} == \${ $0 })`, 'not-possible']);
  if (isNumber(t)) out.push([`let zz = ${v} + to<${other}>(1)`, 'two-types'], [`let zz = to<${other}>(1) < ${v}`, 'two-types'], [`if ${v}\n    do print(1)`, 'two-types'],
    [`let zz = ${v} + true`, 'not-possible'], [`let zz = ${v} * 1e400`, 'no-fit'], [`let ${other} zz = to<${t}>(1)`, 'two-types'], [`let option<${t}> zz = ${v}`, 'two-types']);
  if (isWhole(t)) out.push([`let zz = ${v} + 0.5`, 'no-fit'], [`let zz = ${v} + 99999999999999999999`, 'no-fit'], [`let zz = ${v} / 2`, 'not-possible'], [`let zz = ${v} + 4 / 2`, 'no-fit']);
  if (t === 'f32' || t === 'f64') out.push([`let zz = ${v} % ${v}`, 'not-possible'], [`let zz = ${v} div 2`, 'not-possible'], [`for zz in 0 .. ${v}\n    do print(1)`, 'not-possible']);
  if (t === 'bool') out.push([`let zz = ${v} + 1`, 'not-possible'], [`let zz = ${v} < ${v}`, 'not-possible'], [`let zz = to<int>(${v})`, 'not-possible'], [`let zz = -${v}`, 'not-possible'], [`let zz = ${v} div ${v}`, 'not-possible'], [`let zz = ${v} / ${v}`, 'not-possible']);
  if (t.startsWith('option')) out.push([`do print(${v})`, 'not-possible'], [`let zz = ${v} + 1`, 'not-possible'], [`let zz = ${v} < 1`, 'not-possible'], [`let zz = to<int>(${v})`, 'not-possible']);
  return out;
}

export function damage(from: number, count: number): Tally {
  const t = tally();
  for (let seed = from; seed < from + count; seed++) {
    const { text, types } = typed(seed), r = new Random(seed), rows = text.split('\n'), start = rows.indexOf('fn main()');
    const places = rows.flatMap((l, i) => {
      const name = i > start ? /^  (?:let|var) (?:\S+ )?(v\d+) = /.exec(l)?.[1] : undefined;
      return name && types.has(name) ? [[i, name] as const] : [];
    });
    if (!places.length) continue;
    const [row, name] = places[r.int(places.length)];
    for (const [line, code] of breaks(name, types.get(name)!, r)) {
      const bad = [...rows.slice(0, row + 1), `  ${line}`, ...rows.slice(row + 1)].join('\n'), c = check(parse(bad));
      if (c.unit.errors.length) throw new Error(`${line}: ${c.unit.errors[0].text}`);
      t.add('damaged programs');
      t.add(`refused as ${code}`);
      const here = (e: { line: number; causes: string[] }) => e.line === row + 2 || e.causes.some(p => c.places.get(p)!.line === row + 2);
      if (!c.errors.length || !c.errors.some(e => e.code === code && here(e)) || !c.errors.every(here))
        t.fail(`seed ${seed}: ${line} (${types.get(name)}) gave ${c.errors.map(e => `${e.code} ${e.line} ${e.text}`).join(' | ') || 'nothing'}, wanted ${code} at ${row + 2}\n${bad}`);
      if (c.functions.some(f => f.bad && f.fn.name !== 'main')) t.fail(`seed ${seed}: another function was refused\n${bad}`);
    }
  }
  return t;
}

export function loosen(from: number, count: number): Tally {
  const t = tally();
  for (let seed = from; seed < from + count; seed++) {
    const { text } = typed(seed), all = [...text.matchAll(/to<\w+>(?=\()/g)], r = new Random(seed);
    for (let i = 0; i < 4 && all.length; i++) {
      const m = all[r.int(all.length)], c = check(parse(text.slice(0, m.index) + text.slice(m.index + m[0].length)));
      t.add('programs');
      t.add(c.errors.length ? 'refused' : 'still right');
      const wrong = c.errors.length ? [] : verify(c);
      if (wrong.length) t.fail(`seed ${seed}: ${wrong[0]}\n${text}`);
    }
  }
  return t;
}

export function rings(from: number, count: number): Tally {
  const t = tally();
  /** What a person sees of a program: the types and results of its uses, or that it is refused. */
  const seen = (text: string): string => {
    const c = check(parse(text));
    if (c.unit.errors.length) throw new Error(`${text}\n${c.unit.errors[0].text}`);
    if (c.errors.length) return 'refused';
    const types = [...c.main!.types].flatMap(([id, x]) => /^r\d$/.test(String((c.places.get(id) as { name?: string }).name)) && (c.places.get(id) as { k?: string }).k === 'let' ? [typeText(x)] : []);
    try {
      const r = run(c, { steps: 20_000, depth: 400 });
      return `${types.join()} ${r.lines.join()} ${r.stopped ? 'stopped' : ''}`;
    } catch (e) {
      if (!(e instanceof Unfinished)) throw e;
      return `${types.join()} too long`;
    }
  };
  for (let seed = from; seed < from + count; seed++) {
    const g = ring(seed), named = seed % 3 === 0, first = seen(ringText(g, { named })), same = (what: string, text: string) => {
      t.add('comparisons');
      const now = seen(text);
      if (now !== first) t.fail(`seed ${seed}, ${what}: ${first} and ${now}\n${ringText(g, { named })}\n${text}`);
    };
    t.add('programs');
    if (first !== 'refused') t.add('accepted');
    const text = ringText(g, { named }), report = content(check(parse(text)));
    for (let i = 1; i <= 3; i++) if (content(check(parse(text), { seed: seed * 3 + i })) !== report) t.fail(`seed ${seed}, shuffle ${i}: another report\n${text}`);
    if (g.names.length > 1) {
      const order = g.names.map((_, i) => i);
      same('the other way round', ringText(g, { named, order: [...order].reverse() }));
      same('other names', ringText(g, { named, rename: ['zz', 'm', 'aa'] }));
      if (g.names.length > 2) same('the second one first', ringText(g, { named, order: [1, 0, 2] }));
    }
    if (g.uses.length < 2) continue;
    t.add('comparisons');
    const alone = g.uses.map((_, i) => seen(ringText(g, { named, uses: [i] })));
    if (alone.includes('refused') !== (first === 'refused')) t.fail(`seed ${seed}, each use alone: ${first} and ${alone.join(' | ')}\n${ringText(g, { named })}`);
  }
  return t;
}

/**
 * Every instance is read again without the shortcut, with the bodies of its calls in place. Each place must have the type that the
 * instance has, and each place of a called lambda the type that the instance of that call has. Reading in place is stricter for
 * numbers given to lambdas that call each other: they get their default sooner. Those instances are counted.
 */
export function passes(from: number, count: number): Tally {
  const t = tally(), { expr } = Solver.prototype;
  let seen: { trail: string[]; id: string; c: number }[] = [];
  Solver.prototype.expr = function (e, env, value) {
    const c = expr.call(this, e, env, value);
    if (this.slow) seen.push({ trail: env.trail, id: e.id, c });
    return c;
  };
  try {
    for (let seed = from; seed < from + count; seed++) for (const text of [rounds(seed), wild(seed), ...seed % 4 ? [] : [passed(seed).text, nested(seed)]]) {
      const checker = new Checker(parse(text)), c = checker.run();
      t.add('programs');
      if (c.errors.length) continue;
      t.add('accepted');
      const open = c.instances.find(i => [i.result, ...i.args, ...i.types.values()].some(x => /(^|[(<,])_/.test(x.key)));
      if (open) t.fail(`seed ${seed}: an accepted program has a type that nothing decides, in ${open.key}\n${text}`);
      let differs = false;
      for (const i of c.instances) {
        const s = new Solver(checker);
        s.slow = true;
        s.limit = 5000;
        seen = [];
        checker.read(s, i);
        if (s.over) {
          t.add('instances too long to read in place');
          continue;
        }
        s.verdict();
        s.undecided([]);
        if (s.problems.length) {
          t.add('instances refused if read in place');
          continue;
        }
        for (const { trail, id, c } of seen) {
          const to = trail.reduce<Instance | undefined>((at, node) => {
            const next = at?.calls.get(node);
            return next && !next.print ? next.to : undefined;
          }, i);
          if (!to || !to.lambda && trail.length) continue;
          t.add(trail.length ? 'places compared, in called lambdas' : 'places compared');
          if (to.types.get(id)?.key === s.type(c).key) continue;
          differs = true;
          t.fail(`seed ${seed}: ${[...trail, id].join(' > ')} is ${s.type(c).key} for the caller and ${to.types.get(id)?.key} by itself\n${text}`);
        }
      }
      if (differs) t.add('programs that differ');
    }
  } finally {
    Solver.prototype.expr = expr;
  }
  return t;
}

/** What must hold of every report, whatever the text. */
function fitsTogether(text: string): string | null {
  const c = check(parse(text)), r = report(c), nodes = new Set(c.places.keys());
  format(c.unit);
  if (JSON.stringify(JSON.parse(JSON.stringify(r))) !== JSON.stringify(r)) return 'is no JSON';
  for (const e of r.errors) if (e.node && !nodes.has(e.node)) return `the error ${e.text} has no place`;
  for (const f of r.functions) {
    const lines = text.split('\n'), known = new Set(f.lines.map(l => l.node)), trees = new Set<string>();
    for (const l of f.lines) {
      if (l.parent !== undefined && !known.has(l.parent)) return `${l.node} has no parent`;
      if (l.text && !lines[l.line - 1].includes(l.text.split(' ')[0])) return `${l.node} does not stand in line ${l.line}`;
      const visit = (x: Tree, from: number, to: number): string | null => {
        if (x.from < from || x.to > to || trees.has(x.node)) return `${x.node} does not stand inside`;
        trees.add(x.node);
        if (!x.of.length && !['paren', 'lambda'].includes(x.kind) && l.text.slice(x.from, x.to) !== x.label) return `${x.node} is not ${x.label}`;
        if (x.ref && !nodes.has(x.ref)) return `${x.node} leads nowhere`;
        return x.of.map(y => visit(y, x.from, x.to)).find(y => y) ?? null;
      };
      const wrong = l.values.map(x => visit(x, 0, l.text.length)).find(x => x);
      if (wrong) return wrong;
    }
    for (const w of f.wires) if (!nodes.has(w.from) || !nodes.has(w.to)) return `a wire from ${w.from} to ${w.to}`;
    for (const u of f.instances) for (const x of u.calls) if (x.to !== 'print') {
      const { node, id } = x.to, whole = [...r.functions, ...r.lambdas].find(o => o.node === node)!, to = whole.instances.find(i => i.id === id);
      if (id === undefined && whole.instances.length === 0) continue;
      if (!to?.callers.some(y => y.node === x.node && y.in.node === f.node && y.in.id === u.id)) return `the call ${x.node} and its way back`;
    }
  }
  return null;
}

/** One random edit inside of a line that is no header. */
function edit(text: string, r: Random): { text: string; fn: string } | null {
  const lines = text.split('\n'), inside = lines.flatMap((l, i) => l.startsWith('  ') ? [i] : []);
  if (!inside.length) return null;
  const at = inside[r.int(inside.length)], l = lines[at], n = 2 + r.int(l.length - 1), k = r.int(6), signs = ['(', ')', ' ', '=', '$', '{', '}', '1', 'x', '/', 'div', '->', '"', ':', '@'];
  let row = at;
  while (!lines[row].startsWith('fn ')) row--;
  const fn = /(\w+)(?:<[A-Z][^>]*>)?\(/.exec(lines[row])![1];
  if (k === 0) lines.splice(at, 1);
  else if (k === 1) lines.splice(at, 0, '  '.repeat(1 + r.int(3)) + signs[r.int(signs.length)] + ' ');
  else if (k === 2) lines[at] = l.slice(0, n);
  else if (k === 3) lines[at] = ' '.repeat(r.int(4)) + l;
  else lines[at] = l.slice(0, n) + (k === 4 ? signs[r.int(signs.length)] : '') + l.slice(n + (k === 5 ? 1 + r.int(4) : 0));
  return { text: lines.join('\n'), fn };
}

export function typing(from: number, count: number): Tally {
  const t = tally();
  for (let seed = from; seed < from + count; seed++) {
    const r = new Random(seed), text = [() => typed(seed).text, () => wild(seed), () => passed(seed).text, () => rounds(seed)][seed % 4](), first = check(parse(text)), old = report(first);
    const about = (x: typeof old, n: string) => {
      const f = x.functions.find(f => f.name === n);
      return f && JSON.stringify([f.params, f.result, f.ok, f.open, f.needs.map(n => [n.text, n.node]), f.places.map(p => [p.node, p.type])]);
    };
    for (let i = 0; i < 4; i++) {
      const e = edit(text, r);
      if (!e) continue;
      t.add('edits');
      try {
        const c = check(parse(e.text)), now = report(c), wrong = fitsTogether(e.text);
        if (c.unit.errors.length) t.add('of these cannot be read');
        if (wrong) t.fail(`seed ${seed}: ${wrong}\n${e.text}`);
        t.add('types told as changed', changes(old, now).length);
        if (!now.errors.some(e => e.code === 'limit')) for (const f of first.functions) if (f.fn.name !== e.fn && !reached(first, f.fn.name).has(e.fn)) {
          t.add('functions with no part in it');
          if (about(old, f.fn.name) !== about(now, f.fn.name)) t.fail(`seed ${seed}: an edit in ${e.fn} changed ${f.fn.name}\n${text}\n${e.text}`);
        }
      } catch (x) {
        t.fail(`seed ${seed}: ${(x as Error).stack}\n${e.text}`);
      }
    }
    const lines = text.split('\n'), inside = lines.flatMap((l, i) => l.startsWith('  ') && !/^ *(elif|else)/.test(l) ? [i] : []), at = inside[r.int(inside.length)];
    lines.splice(at, 0, `${/^ */.exec(lines[at])![0]}note put in`);
    const told = changes(old, report(check(parse(lines.join('\n')))));
    t.add('edits that change no type');
    if (told.length) t.fail(`seed ${seed}: a note is told as a change: ${JSON.stringify(told[0])}\n${lines.join('\n')}`);
  }
  return t;
}

type Sum = { text: string; v: number } | { op: string; a: Sum; b: Sum; v: number; whole: boolean };

/**
 * Sums of small numbers whose steps are exact in an `int` and in a `float`, computed by JavaScript. Each is printed with its numbers in
 * the text, and then with some of them in other places. What is accepted has to print the same.
 */
export function moves(from: number, count: number): Tally {
  const t = tally();
  for (let seed = from; seed < from + count; seed++) {
    const r = new Random(seed), pick = <T,>(a: T[]) => a[r.int(a.length)], whole = (x: Sum) => 'op' in x ? x.whole : !x.text.includes('.');
    const make = (d: number, want: boolean): Sum => {
      for (let tries = 0; d > 0 && tries < 30; tries++) {
        const op = pick(want ? ['+', '-', '*', 'div', '%', 'div'] : ['+', '-', '*', '/', '/']);
        const a = make(d - 1 - r.int(2), want || op === '/' && r.int(3) > 0), b = make(d - 1 - r.int(2), want || r.int(3) > 0), [x, y] = [a.v, b.v];
        if ((op === '/' || op === 'div' || op === '%') && y === 0) continue;
        const v = op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : op === '/' ? x / y : op === 'div' ? Math.trunc(x / y) : x % y;
        if (Math.abs(v) > 1000 || !Number.isInteger(v * 1024) || v === 0 && !want || op !== '/' && whole(a) && whole(b) !== want) continue;
        return { op, a, b, v, whole: want };
      }
      const text = want ? String(1 + r.int(9)) : pick(['0.5', '1.5', '2.0', '0.25']);
      return { text, v: Number(text) };
    };
    const sum = make(3, r.int(2) === 0);
    const text = (x: Sum, leaf: (text: string) => string): string => 'op' in x ? `(${text(x.a, leaf)} ${x.op} ${text(x.b, leaf)})` : leaf(x.text);
    if (!('op' in sum)) continue;
    const places = (share: number) => {
      const names: [string, string][] = [];
      const e = text(sum, s => {
        if (r.next() >= share) return s;
        names.push([`v${names.length}`, s]);
        return names.at(-1)![0];
      });
      return { e, names };
    };
    const inside = (share: number, words: string[]) => {
      const { e, names } = places(share);
      return `fn main()\n${names.map(([n, s]) => `  ${pick(words)} ${n} = ${s}\n`).join('')}  do print(${e})\n`;
    };
    const steps = (word: string) => {
      const out: string[] = [], step = (x: Sum): string => {
        if (!('op' in x)) return x.text;
        const line = `${step(x.a)} ${x.op} ${step(x.b)}`;
        out.push(`  ${word} t${out.length} = ${line}\n`);
        return `t${out.length - 1}`;
      };
      const last = step(sum);
      return `fn main()\n${out.join('')}  do print(${last})\n`;
    };
    const given = (lambda: boolean) => {
      const { e, names } = places(0.6), list = names.map(([n]) => n).join(', '), values = names.map(([, s]) => s).join(', ');
      return lambda ? `fn main()\n  let f = \${ ${list ? list + ' -> ' : ''}${e} }\n  do print(f(${values}))\n` : `fn f(${list})\n  return ${e}\n\nfn main()\n  do print(f(${values}))\n`;
    };
    const all = { text: inside(0, ['let']), let: inside(1, ['let']), var: inside(1, ['var']), mixed: inside(0.5, ['let', 'var']), 'steps in let': steps('let'), 'steps in var': steps('var'), parameter: given(false), lambda: given(true) };
    t.add('sums');
    for (const [name, body] of Object.entries(all)) {
      const c = check(parse(HEAD + body));
      if (c.unit.errors.length) throw new Error(`${body}\n${c.unit.errors[0].text}`);
      if (c.errors.length) {
        t.add('refused');
        if (['text', 'let', 'steps in let'].includes(name)) t.fail(`seed ${seed}: bare numbers are refused as ${name}: ${c.errors[0].text}\n${body}`);
        continue;
      }
      t.add('places compared');
      const got = run(c).lines.join();
      if (Math.fround(Number(got)) !== sum.v) t.fail(`seed ${seed}: ${got} as ${name}, not ${sum.v}\n${body}`);
    }
  }
  return t;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const all: Record<string, (from: number, count: number) => Tally> = { order, needs, search, damage, loosen, passes, rings, moves, typing };
  const [, , name, from, count] = process.argv, time = performance.now();
  const result = all[name](Number(from), Number(count));
  result.failures.forEach(f => console.log(f + '\n'));
  console.log(name, JSON.stringify(result.counts), `${((performance.now() - time) / 1000).toFixed(1)} s`);
}
