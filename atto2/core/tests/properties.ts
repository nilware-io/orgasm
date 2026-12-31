/**
 * Properties of the checker on random programs. Each function takes a range of seeds and returns
 * counts and the first failures. `node tests/properties.ts <name> <from> <count>` runs one of them.
 *
 *   order     other orders of functions, and other inner orders, give the same report
 *   needs     what a function is said to need agrees with its body, read with real types written in
 *   search    small programs without functions: the checker against a search through all types
 *   damage    a correct program with one thing broken is refused, at the broken line and only there
 *   loosen    a conversion taken away from a correct program: refused, or right by the verifier
 *   passes    a lambda has the same types where its caller reads it and as an instance of its own, and
 *             no type of an accepted program is open
 */
import { pathToFileURL } from 'node:url';
import { parse } from '../src/syntax.ts';
import { check, Checker, typeText, type Checked, type Instance } from '../src/check.ts';
import { report } from '../src/report.ts';
import { fits, isNumber, isWhole, readNumber } from '../src/number.ts';
import { Random, Solver } from '../src/solve.ts';
import { format } from '../src/print.ts';
import { rounds, typed, wild, NUMBERS } from './random.ts';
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
  for (let seed = from; seed < from + count; seed++) for (const text of [wild(seed), ...seed % 4 ? [] : [typed(seed).text]]) {
    const first = check(parse(text)), want = content(first);
    t.add('programs');
    t.add('functions', first.functions.length);
    t.add('functions accepted', first.functions.filter(f => !f.bad).length);
    t.add('programs accepted', first.errors.length ? 0 : 1);
    t.add('errors', first.errors.length);
    t.add('most looks', Math.max(0, first.looks - (t.counts['most looks'] ?? 0)));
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
    const text = seed % 3 ? wild(seed) : typed(seed).text, base = check(parse(text)), r = new Random(seed);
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
        if ([g.name, ...below].some(n => reached(base, n).has(n))) t.add('in or above a function that calls itself');
        if (list !== 'refused') t.add('of these possible');
        if (mine.length && mine.every(e => e.late)) {
          const headers = base.functions.filter(f => f.header).map(f => f.fn.name + '#');
          const left = withoutUncalled(() => check(parse(text + use))).errors.filter(e => /^probe#/.test(e.trail[0] ?? e.node));
          if (!left.length) t.add('not in the list, lambda that is never called');
          else if (left.every(e => [e.node, ...e.trail].some(n => headers.some(h => n.startsWith(h))))) t.add('not in the list, whole header');
          else t.fail(`seed ${seed}: ${g.name}(${args.join(', ')}) not in the list: ${left[0].text}\n${text}`);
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
      const a = expr(vars, d - 1), b = expr(vars, d - 1), op = pick(['+', '*', '%', '<', '==', '?']);
      const plain = (e: Text) => /^[\d.]+$/.test(e.text) || e.text.startsWith('(#');
      if (plain(a) && plain(b) && '+*%'.includes(op)) return a;
      const both = (v: string[]) => {
        const x = b.types(v);
        return a.types(v).filter(k => x.includes(k));
      };
      if (op === '?') return { text: `(true ? ${a.text} : ${b.text})`, types: both };
      const text = `(${a.text} ${op} ${b.text})`;
      if (op === '<') return { text, types: v => both(v).some(isNumber) ? ['bool'] : [] };
      if (op === '==') return { text, types: v => both(v).length ? ['bool'] : [] };
      return { text, types: v => both(v).filter(op === '%' ? isWhole : isNumber) };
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
  if (isWhole(t)) out.push([`let zz = ${v} + 0.5`, 'no-fit'], [`let zz = ${v} + 99999999999999999999`, 'no-fit']);
  if (t === 'f32' || t === 'f64') out.push([`let zz = ${v} % ${v}`, 'not-possible'], [`for zz in 0 .. ${v}\n    do print(1)`, 'not-possible']);
  if (t === 'bool') out.push([`let zz = ${v} + 1`, 'not-possible'], [`let zz = ${v} < ${v}`, 'not-possible'], [`let zz = to<int>(${v})`, 'not-possible'], [`let zz = -${v}`, 'not-possible']);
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

/** Every place of a lambda body as the solver of its caller saw it, against the instance made from the call. */
export function passes(from: number, count: number): Tally {
  const t = tally(), { solve } = Checker.prototype, { expr } = Solver.prototype;
  let seen: { s: Solver; trail: string[]; id: string; c: number }[] = [];
  let last = '';
  const all: { i: Instance; trail: string[]; id: string; type: string }[] = [];
  Solver.prototype.expr = function (e, env, value) {
    const c = expr.call(this, e, env, value);
    if (env.trail.length) seen.push({ s: this, trail: env.trail, id: e.id, c });
    return c;
  };
  Checker.prototype.solve = function (i) {
    seen = [];
    solve.call(this, i);
    if (!i.problems.length) for (const { s, trail, id, c } of seen) all.push({ i, trail, id, type: s.type(c).key });
  };
  try {
    for (let seed = from; seed < from + count; seed++) for (const text of [rounds(seed), wild(seed)]) {
      all.length = 0;
      const c = check(parse(text));
      t.add('programs');
      if (c.errors.length) continue;
      t.add('accepted');
      const open = c.instances.find(i => [i.result, ...i.args, ...i.types.values()].some(x => /(^|[(<,])_/.test(x.key)));
      if (open) t.fail(`seed ${seed}: an accepted program has a type that nothing decides, in ${open.key}\n${text}`);
      for (const { i, trail, id, type } of all) {
        const to = trail.reduce<Instance | undefined>((at, node) => {
          const next = at?.calls.get(node);
          return next && !next.print ? next.to : undefined;
        }, i);
        if (!to?.lambda) continue;
        t.add('places compared');
        if (to.types.get(id)?.key === type) continue;
        if (last !== text) t.add('programs that differ');
        last = text;
        t.fail(`seed ${seed}: ${[...trail, id].join(' > ')} is ${type} for the caller and ${to.types.get(id)?.key} by itself\n${text}`);
      }
    }
  } finally {
    Solver.prototype.expr = expr;
    Checker.prototype.solve = solve;
  }
  return t;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const all: Record<string, (from: number, count: number) => Tally> = { order, needs, search, damage, loosen, passes };
  const [, , name, from, count] = process.argv, time = performance.now();
  const result = all[name](Number(from), Number(count));
  result.failures.forEach(f => console.log(f + '\n'));
  console.log(name, JSON.stringify(result.counts), `${((performance.now() - time) / 1000).toFixed(1)} s`);
}
