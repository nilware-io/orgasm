/**
 * What an edit changed: compares two reports of one program and lists every type that is another one now.
 *
 * A later line may decide the type of a number (language.md 6), so an edit can change types far from it. The view marks them until
 * the person has seen them.
 *
 * Which place is which
 * --------------------
 * A line that is put in shifts all node numbers, so nodes are not compared by their numbers. Functions belong together by name.
 * Their lines do if they read the same and stand in the same order; then their expressions belong together too. Of the
 * lines that are left between two such lines, two of one kind that declare the same name belong together: such a line is `edited`,
 * and only the type of its name is compared.
 *
 * What is no change
 * -----------------
 * Another number of an open type (`T2` for `T1`), if it is so everywhere in the function. A new use of a function beside the old
 * ones. A type that is not known on one of the two sides. A number that each use decides, as long as the uses give it the type of
 * the other side: `int` before and `200` now is a change if some use makes it a `u8`, or if there is no use. A function with a line that cannot be read: compare
 * with the last report in which it could.
 *
 * language.md 11.7.
 */
import type { FnReport, LambdaReport, Report, Row, Tree } from './report.ts';

/**
 * `node` is a place in the later report. `name` is what is declared there. `use`: the types with which a function or lambda is used,
 * as `int, float`; it is there only if old ones are gone and new ones came.
 */
export interface Change { function: string; node: string; line: number; column: number; what: 'param' | 'result' | 'name' | 'value' | 'use'; name?: string; before: string; after: string; edited: boolean }

/** The most cells of the table that finds equal lines. Above it, each line takes the next equal one. */
const TABLE = 4_000_000;

function pairs(a: string[], b: string[]): [number, number][] {
  let start = 0, x = a.length, y = b.length;
  while (start < x && start < y && a[start] === b[start]) start++;
  while (x > start && y > start && a[x - 1] === b[y - 1]) [x, y] = [x - 1, y - 1];
  const out: [number, number][] = Array.from({ length: start }, (_, i) => [i, i]), n = x - start, m = y - start;
  if (n * m > TABLE) {
    const at = new Map<string, number[]>();
    for (let j = y - 1; j >= start; j--) at.get(b[j])?.push(j) ?? at.set(b[j], [j]);
    for (let i = start, last = start - 1; i < x; i++) {
      const all = at.get(a[i]) ?? [];
      while (all.length && all.at(-1)! <= last) all.pop();
      if (all.length) out.push([i, last = all.pop()!]);
    }
  } else {
    const best = new Uint32Array((n + 1) * (m + 1)), cell = (i: number, j: number) => i * (m + 1) + j;
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
      best[cell(i, j)] = a[start + i] === b[start + j] ? best[cell(i + 1, j + 1)] + 1 : Math.max(best[cell(i + 1, j)], best[cell(i, j + 1)]);
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a[start + i] === b[start + j]) out.push([start + i++, start + j++]);
      else if (best[cell(i + 1, j)] >= best[cell(i, j + 1)]) i++;
      else j++;
    }
  }
  for (let i = 0; x + i < a.length; i++) out.push([x + i, y + i]);
  return out;
}

/** The lines as texts that say how deep they stand. */
function keys(rows: Row[]): string[] {
  const depth = new Map<string, number>();
  return rows.map(r => {
    const d = r.parent === undefined ? 0 : depth.get(r.parent)! + 1;
    depth.set(r.node, d);
    return `${d} ${r.arm ?? ''} ${r.text}`;
  });
}

type Side = { f: FnReport; lambdas: Map<string, LambdaReport>; types: Map<string, string>; used: (node: string) => string[]; at: Map<string, { line: number; column: number }> };

function side(r: Report, f: FnReport): Side {
  const lambdas = new Map(r.lambdas.filter(l => l.in === f.node).map(l => [l.node, l])), all = [f, ...lambdas.values()].flatMap(x => x.places);
  let uses: Map<string, Set<string>> | undefined;
  const used = (node: string) => {
    if (!uses) {
      uses = new Map();
      for (const x of [f, ...lambdas.values()]) for (const u of x.instances) for (const p of u.places) uses.get(p.node)?.add(p.type) ?? uses.set(p.node, new Set([p.type]));
    }
    return [...uses.get(node) ?? []].sort();
  };
  return { f, lambdas, types: new Map(all.map(p => [p.node, p.type])), used, at: new Map(all.map(p => [p.node, p])) };
}

function compare(a: Side, b: Side): Change[] {
  const out: Change[] = [], nodes = new Map<string, string>(), there = new Map<string, string>(), back = new Map<string, string>();
  const unknown = (t: string | undefined) => t === undefined || t.endsWith('?'), number = (t: string) => /^-?[\d.]/.test(t);
  /** One open type has one name on each side. */
  const open = (x: string, y: string): boolean => {
    if (!there.has(x) && !back.has(y)) {
      there.set(x, y);
      back.set(y, x);
    }
    return there.get(x) === y && back.get(y) === x;
  };
  const same = (x: string, y: string): boolean => {
    const words = (t: string) => t.match(/lambda \w+#\d+|\w+|[<>, ]+/g) ?? [], [p, q] = [words(x), words(y)];
    return p.length === q.length && p.every((w, i) => {
      if (/^[A-Z]/.test(w) && /^[A-Z]/.test(q[i])) return open(w, q[i]);
      if (w.startsWith('lambda ') && q[i].startsWith('lambda ')) {
        const from = w.slice(7), to = q[i].slice(7);
        return nodes.get(from) === to || !nodes.has(from) && ![...nodes.values()].includes(to);
      }
      return w === q[i];
    });
  };
  const tell = (what: Change['what'], node: string, x: string | undefined, y: string | undefined, edited: boolean, name?: string, was = node) => {
    if (unknown(x) || unknown(y)) return;
    if (number(x!) || number(y!)) {
      if (number(x!) && number(y!)) return;
      const other = number(x!) ? y! : x!, uses = (number(x!) ? a.used(was) : b.used(node)).filter(t => !unknown(t));
      if (uses.every(t => t === other) && (number(x!) || uses.length)) return;
      if (number(x!)) x = uses.join(' | ');
      else if (uses.length) y = uses.join(' | ');
    } else if (same(x!, y!)) return;
    const at = b.at.get(node) ?? b.lambdas.get(node) ?? b.f;
    out.push({ function: b.f.name, node, line: at.line, column: at.column, what, name, before: x!, after: y!, edited });
  };
  const later: (() => void)[] = [];
  const value = (x: Tree, y: Tree) => {
    nodes.set(x.node, y.node);
    later.push(() => tell('value', y.node, a.types.get(x.node), b.types.get(y.node), false, undefined, x.node));
    const [l, m] = [a.lambdas.get(x.node), b.lambdas.get(y.node)];
    if (l && m) l.params.forEach((p, i) => {
      const q = m.params[i];
      if (p.node !== x.node) nodes.set(p.node, q.node);
      later.push(() => tell('param', q.node, p.type, q.type, false, q.name, p.node));
    });
    x.of.forEach((t, i) => value(t, y.of[i]));
  };
  const line = (x: Row, y: Row, edited: boolean) => {
    nodes.set(x.node, y.node);
    if (y.name && y.kind !== 'set') later.push(() => tell('name', y.node, a.types.get(x.node), b.types.get(y.node), edited, y.name, x.node));
    if (!edited) x.values.forEach((t, i) => value(t, y.values[i]));
  };
  const [p, q] = [a.f.lines, b.f.lines], equal = pairs(keys(p), keys(q));
  let i = 0, j = 0;
  for (const [x, y] of [...equal, [p.length, q.length]]) {
    const left = q.slice(j, y).filter(r => r.name && r.kind !== 'set');
    for (const r of p.slice(i, x)) {
      const n = left.findIndex(l => l.name === r.name && (l.kind === 'for') === (r.kind === 'for'));
      if (n >= 0 && r.kind !== 'set') line(r, left.splice(n, 1)[0], true);
    }
    if (x < p.length) line(p[x], q[y], false);
    [i, j] = [x + 1, y + 1];
  }
  a.f.params.forEach((x, n) => {
    const y = b.f.params.find(y => y.name === x.name) ?? (a.f.params.length === b.f.params.length ? b.f.params[n] : undefined);
    if (y) tell('param', y.node, x.type, y.type, false, y.name, x.node);
  });
  tell('result', b.f.node, a.f.result, b.f.result, false, undefined, a.f.node);
  later.forEach(f => f());
  const uses = (x: FnReport | LambdaReport, y: FnReport | LambdaReport) => {
    const [old, now] = [x, y].map(f => f.instances.filter(u => u.args.length).map(u => u.args.join(', ')));
    const gone = old.filter(u => !now.some(n => same(u, n))), come = now.filter(u => !old.some(o => same(o, u)));
    if (gone.length && come.length) out.push({ function: b.f.name, node: y.node, line: y.line, column: y.column, what: 'use', before: gone.join(' | '), after: come.join(' | '), edited: false });
  };
  uses(a.f, b.f);
  for (const [x, l] of a.lambdas) {
    const m = b.lambdas.get(nodes.get(x) ?? '');
    if (m) uses(l, m);
  }
  const place = (n: string) => Number(n.split('#')[1]), rank = ['param', 'result', 'use', 'name', 'value'];
  return out.sort((x, y) => place(x.node) - place(y.node) || rank.indexOf(x.what) - rank.indexOf(y.what));
}

/** All types that are other ones in `after`, in the order of its functions and places. */
export function changes(before: Report, after: Report): Change[] {
  const readable = (f: FnReport) => f.lines.every(l => l.kind !== 'bad');
  return after.functions.flatMap(f => {
    const old = before.functions.find(o => o.name === f.name);
    return old && readable(old) && readable(f) ? compare(side(before, old), side(after, f)) : [];
  });
}
