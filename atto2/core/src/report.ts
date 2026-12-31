/**
 * What `check --json` gives: one record per function, use and place. The view, agents and editors
 * read this and compute no types themselves. language.md 11.7 and 15.
 *
 * There is a report for every text, also for one with errors, with lines that cannot be read (kind `bad`), and for a check that
 * ran out of time (`stopped`).
 *
 * `lines` is the function as a tree of statements, and `values` of a line are its expressions as trees, with their place in the
 * text of the line. A tree has no types: they are in `places`, by node, once for the function with everything open and once for
 * each use in `instances`. `wires` leads from the place where a name is declared to each place that reads it, and from an
 * assignment to the `var`. Lines, trees and wires hold without types.
 *
 * `calls` of a use has for each call the instance it leads to: that is what a view opens when a person zooms into a call. `callers`
 * is the way back.
 */
import { typeText, type Checked, type Instance, type Need, type Open, type Typed } from './check.ts';
import { compareNodes, type Type } from './solve.ts';
import { exprText, typeText as written } from './print.ts';
import { isNumber, loses, showExact } from './number.ts';
import { ALIAS, parts, walk, walkBody, type Expr, type Fn, type Lambda, type Stmt } from './syntax.ts';

export interface Spot { node: string; line: number; column: number }
/**
 * An expression. `from` and `to`: its place in the `text` of the line. `label`: the operator, name or number in it. `ref`: what a
 * name stands for, the node of a declaration or a function, and for `$0` its lambda. `exact`: its value, if it has only numbers.
 * `type`: the written target of a conversion. A lambda is one of `lambdas`; its body is `of[0]`.
 */
export interface Tree { node: string; kind: Expr['k']; label: string; from: number; to: number; of: Tree[]; ref?: string; exact?: string; type?: string }
/**
 * `parent` is the statement around it, and `arm` which of the blocks of an `if`; the `else` is the last. `values`: one tree, for a
 * `for` both ends, for an `if` one for each condition. `reads` and `changes`, on `if`, `while` and `for`: the names from outside that it
 * uses, and the `var`s from outside that it assigns.
 */
export interface Row extends Spot {
  kind: Stmt['k']; text: string; name?: string; tag?: string; parent?: string; arm?: number; arms?: number; values: Tree[]; reads?: string[]; changes?: string[];
}
/**
 * `value`: `to` reads the name, in a lambda a copy of it. `assign`: a line gives the `var` a new value. `update`: a line such as
 * `x += 1` also reads it. `function`: `to` names a function.
 */
export interface Wire { from: string; to: string; kind: 'value' | 'assign' | 'update' | 'function' }
/** `loses`: a value can change. It is not there if an open type decides it. */
export interface Conversion { node: string; from: string; to: string; loses?: boolean }
/** A function or lambda with the types of one use. Without `id` it has an error and no finished types: it opens with everything open. */
export interface Goal { node: string; id?: string }
export interface Use {
  id: string; args: string[]; result: string;
  /** For a lambda: the types of what it copies. */
  copies?: string[];
  places: Typed[]; conversions: Conversion[];
  calls: { node: string; to: Goal | 'print' }[]; callers: { node: string; in: Goal }[];
}
/** `ports`: the parameters it speaks of; the function's own node stands for its result. `trail`: the calls that lead from the function to the place. */
export interface NeedReport extends Spot { text: string; trail: Spot[]; ports: string[] }
export interface Port { name: string; node: string; type: string }
interface Header { params: Port[]; result: string; open: Open[]; needs: NeedReport[]; places: (Spot & Typed)[]; conversions: Conversion[]; instances: Use[] }
export interface FnReport extends Header, Spot { name: string; tag?: string; ok: boolean; lines: Row[]; wires: Wire[] }
/** `in`: the function it stands in. `copies`: the declarations of what it copies. */
export interface LambdaReport extends Header, Spot { in: string; copies: string[] }
/** `meets`: the line or call at which two types come together, if that is another place than the error's own. With another order of the lines it can be another one. */
export interface ErrorReport extends Spot { code: string; text: string; trail: Spot[]; causes: Spot[]; meets?: Spot }
export interface Report {
  version: 1; unit: string; stopped: boolean; main?: Goal; functions: FnReport[]; lambdas: LambdaReport[]; errors: ErrorReport[];
}

/** Like `typeText`, but two lambdas have two names. */
const typeName = (t: Type): string => t.head.startsWith('lambda:') ? `lambda ${t.head.slice(7)}` : t.head === 'option' ? `option<${typeName(t.of[0])}>` : typeText(t);

function label(e: Expr): string {
  switch (e.k) {
    case 'number': return e.text;
    case 'bool': return String(e.value);
    case 'name': return e.name;
    case 'pin': return `$${e.n}`;
    case 'neg': return '-';
    case 'not': return '!';
    case 'binary': return e.op;
    case 'choice': return '?';
    case 'paren': return '( )';
    case 'call': return e.f.k === 'name' ? e.f.name : 'call';
    case 'to': return `to<${written(e.type)}>`;
    default: return e.k;
  }
}
/** The text of a line and the trees of its expressions. */
function read(s: Stmt): { text: string; values: Tree[] } {
  let text = '';
  const values: Tree[] = [], spans = new Map<Expr, [number, number]>();
  const tree = (e: Expr, pins: string): Tree => {
    const [from, to] = spans.get(e)!, inner = e.k === 'lambda' ? e.id : pins;
    const ref = e.k === 'name' ? e.local?.key ?? (e.fn && e.fn !== 'print' ? `${e.fn}#0` : undefined) : e.k === 'pin' ? pins || undefined : undefined;
    return { node: e.id, kind: e.k, label: label(e), from, to, of: parts(e).map(x => tree(x, inner)), ref, exact: e.exact && showExact(e.exact), type: e.k === 'to' ? written(e.type) : undefined };
  };
  const add = (before: string, e: Expr) => {
    text += before;
    text += exprText(e, (x, from, to) => spans.set(x, [from, to]), text.length);
    values.push(tree(e, ''));
  };
  switch (s.k) {
    case 'let': case 'var': add(`${s.k} ${s.type ? written(s.type) + ' ' : ''}${s.name} = `, s.e); break;
    case 'set': add(`${s.name} ${s.op} `, s.e); break;
    case 'do': case 'while': add(`${s.k} `, s.e); break;
    case 'return':
      if (s.e) add('return ', s.e);
      else text = 'return';
      break;
    case 'for':
      add(`for ${s.name} in `, s.a);
      add(' .. ', s.b);
      break;
    case 'if': s.arms.forEach((a, i) => add(i ? '; elif ' : 'if ', a.e)); break;
    case 'note': text = s.text ? `note ${s.text}` : 'note'; break;
    case 'bad': text = s.text; break;
    default: text = s.k;
  }
  return { text, values };
}

/** What a frame takes from outside and what it changes there. */
function edges(s: Stmt): { reads: string[]; changes: string[] } {
  const own = new Set<string>(), reads = new Set<string>(), changes = new Set<string>();
  const name = (e: Expr) => {
    if (e.k === 'lambda') e.params?.forEach(p => own.add(p.id));
    if (e.k === 'name' && e.local) reads.add(e.local.key);
  };
  walkBody([s], x => {
    if ('local' in x && x.local && x.k !== 'set') own.add(x.local.key);
    if (x.k !== 'set' || !x.local) return;
    changes.add(x.local.key);
    if (x.op !== '=') reads.add(x.local.key);
  }, name);
  const outside = (all: Set<string>) => [...all].filter(k => !own.has(k)).sort(compareNodes);
  return { reads: outside(reads), changes: outside(changes) };
}

function rows(body: Stmt[], parent?: string, arm?: number): Row[] {
  return body.flatMap(s => {
    const row: Row = { node: s.id, line: s.line, column: s.column, kind: s.k, ...read(s), name: 'name' in s ? s.name : undefined, tag: s.tag, parent, arm };
    if (s.k === 'if' || s.k === 'while' || s.k === 'for') Object.assign(row, edges(s));
    if (s.k === 'if') return [{ ...row, arms: s.arms.length + (s.other ? 1 : 0) }, ...s.arms.flatMap((a, i) => rows(a.body, s.id, i)), ...s.other ? rows(s.other.body, s.id, s.arms.length) : []];
    return 'body' in s ? [row, ...rows(s.body, s.id)] : [row];
  });
}

function wires(f: Fn): Wire[] {
  const out: Wire[] = [];
  walkBody(f.body, s => {
    if (s.k !== 'set' || !s.local) return;
    if (s.op !== '=') out.push({ from: s.local.key, to: s.id, kind: 'update' });
    out.push({ from: s.id, to: s.local.key, kind: 'assign' });
  }, e => {
    if (e.k === 'name' && e.local) out.push({ from: e.local.key, to: e.id, kind: 'value' });
    if (e.k === 'name' && e.fn && e.fn !== 'print') out.push({ from: `${e.fn}#0`, to: e.id, kind: 'function' });
  });
  return out;
}

/** The conversions that stand in a function, without those of its lambdas, or in a lambda without those of inner ones. */
function conversions(of: Fn | Lambda): (Expr & { k: 'to' })[] {
  const out: (Expr & { k: 'to' })[] = [], visit = (e: Expr): void => {
    if (e.k === 'to') out.push(e);
    if (e.k !== 'lambda') parts(e).forEach(visit);
  };
  if ('body' in of && Array.isArray(of.body)) {
    const inner = new Set<Expr>();
    walkBody(of.body, () => { }, e => { if (e.k === 'lambda') walk(e.body, x => inner.add(x)); });
    walkBody(of.body, () => { }, e => { if (e.k === 'to' && !inner.has(e)) out.push(e); });
  } else visit((of as Lambda).body);
  return out;
}
const REAL: Record<string, string> = ALIAS;
function convert(all: (Expr & { k: 'to' })[], places: Typed[]): Conversion[] {
  const types = new Map(places.map(p => [p.node, p.type]));
  return all.flatMap(e => {
    const from = types.get(e.a.id), to = types.get(e.id);
    if (from === undefined || to === undefined) return [];
    const [a, b] = [REAL[from] ?? from, REAL[to] ?? to];
    return [{ node: e.id, from, to, loses: from === to ? false : isNumber(a) && isNumber(b) ? loses(a, b) : undefined }];
  });
}

export function report(c: Checked): Report {
  const spot = (node: string): Spot => ({ node, line: c.places.get(node)!.line, column: c.places.get(node)!.column });
  const names = new Map<string, string>();
  for (const [id, p] of c.places) if ('name' in p && !('fn' in p)) names.set(id, String(p.name));
  const owner = (i: Instance) => i.fn?.id ?? i.lambda!.id, known = new Set(c.instances), goal = (i: Instance): Goal => known.has(i) ? { node: owner(i), id: `i${i.no}` } : { node: owner(i) };
  const nodes = <T,>(all: Map<string, T>): [string, T][] => [...all].sort((a, b) => compareNodes(a[0], b[0]));
  const callers = new Map<Instance, { node: string; in: Goal }[]>(), byOwner = new Map<string, Instance[]>();
  for (const i of c.instances) {
    byOwner.get(owner(i))?.push(i) ?? byOwner.set(owner(i), [i]);
    for (const [node, t] of nodes(i.calls)) if (!t.print && known.has(t.to)) callers.get(t.to)?.push({ node, in: goal(i) }) ?? callers.set(t.to, [{ node, in: goal(i) }]);
  }
  const uses = (of: Fn | Lambda, all: (Expr & { k: 'to' })[]): Use[] => (byOwner.get(of.id) ?? []).map(i => {
    const places = nodes(i.types).map(([node, t]) => ({ node, name: names.get(node), type: typeName(t) }));
    return {
      id: goal(i).id!, args: i.args.map(typeName), result: typeName(i.result), copies: i.lambda ? i.inside.slice(0, i.lambda.copies.length).map(typeName) : undefined,
      places, conversions: convert(all, places), calls: nodes(i.calls).map(([node, t]) => ({ node, to: t.print ? 'print' as const : goal(t.to) })), callers: callers.get(i) ?? [],
    };
  });
  const need = (n: Need): NeedReport => ({ ...spot(n.node), text: n.text, trail: n.trail.map(spot), ports: n.ports });
  const header = (of: Fn | Lambda, x: { params: string[]; result: string; open: Open[]; needs: Need[]; places: Typed[] } | undefined, params: { name: string; node: string }[]): Header => {
    const all = conversions(of);
    return {
      params: params.map((p, i) => ({ ...p, type: x?.params[i] ?? '?' })), result: x?.result ?? '?', open: x?.open ?? [], needs: x?.needs.map(need) ?? [],
      places: x?.places.map(p => ({ ...p, ...spot(p.node) })) ?? [], conversions: convert(all, x?.places ?? []), instances: uses(of, all),
    };
  };
  const infos = new Map(c.lambdas.map(l => [l.lambda.id, l])), lambdas: LambdaReport[] = [];
  for (const { fn } of c.functions) walkBody(fn.body, () => { }, e => {
    if (e.k !== 'lambda') return;
    const params = e.params?.map(p => ({ name: p.name, node: p.id })) ?? Array.from({ length: e.pins }, (_, i) => ({ name: `$${i}`, node: e.id }));
    lambdas.push({ ...spot(e.id), in: fn.id, copies: e.copies.map(l => l.key), ...header(e, infos.get(e.id), params) });
  });
  return {
    version: 1, unit: c.unit.name, stopped: c.stopped, main: c.main ? goal(c.main) : undefined,
    functions: c.functions.map(f => ({
      name: f.fn.name, ...spot(f.fn.id), tag: f.fn.tag, ok: !f.bad, lines: rows(f.fn.body), wires: wires(f.fn),
      ...header(f.fn, f, f.fn.params.map(p => ({ name: p.name, node: p.id }))),
    })),
    lambdas,
    errors: c.errors.map(e => ({ code: e.code, text: e.text, node: e.node, line: e.line, column: e.column, trail: e.trail.map(spot), causes: e.causes.map(spot), ...e.meets && { meets: spot(e.meets) } })),
  };
}
