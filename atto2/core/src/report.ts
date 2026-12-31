/**
 * What `check --json` gives: one record per function, use and place. The view, agents and editors
 * read this and compute no types themselves. language.md 11.7.
 *
 * `lines` is the function as a tree of statements, and `wires` leads from the place where a name is
 * declared to each place that reads it, and from an assignment to the `var`. Both hold without types. `instances` have the types of one use, and
 * for each call the instance it leads to: that is what a view opens when a person zooms into a call.
 */
import { typeText, type Checked, type Instance } from './check.ts';
import { compareNodes, type Type } from './solve.ts';
import { exprText, typeText as written } from './print.ts';
import { walkBody, type Fn, type Stmt } from './syntax.ts';

export interface Spot { node: string; line: number; column: number }
/** `parent` is the statement around it, and `arm` which of the blocks of an `if`; the `else` is the last. */
export interface Row extends Spot { kind: string; text: string; parent?: string; arm?: number }
/** `to` is a place that reads the name; in a lambda the name is copied. */
export interface Wire { from: string; to: string }
export interface Use {
  id: string; args: string[]; result: string;
  places: { node: string; name?: string; type: string }[];
  calls: { node: string; to: { node: string; id: string } | 'print' }[];
}
export interface Report {
  unit: string;
  functions: {
    name: string; node: string; params: { name: string; node: string; type: string }[]; result: string; ok: boolean;
    lines: Row[]; wires: Wire[];
    needs: (Spot & { text: string; trail: string[] })[];
    places: (Spot & { name?: string; type: string })[];
    instances: Use[];
  }[];
  lambdas: (Spot & { instances: Use[] })[];
  errors: (Spot & { code: string; text: string; trail: Spot[]; causes: Spot[] })[];
}

/** Like `typeText`, but two lambdas have two names. */
const typeName = (t: Type): string => t.head.startsWith('lambda:') ? `lambda ${t.head.slice(7)}` : t.head === 'option' ? `option<${typeName(t.of[0])}>` : typeText(t);

function rowText(s: Stmt): string {
  switch (s.k) {
    case 'let': case 'var': return `${s.k} ${s.type ? written(s.type) + ' ' : ''}${s.name} = ${exprText(s.e)}`;
    case 'set': return `${s.name} ${s.op} ${exprText(s.e)}`;
    case 'do': case 'while': return `${s.k} ${exprText(s.e)}`;
    case 'return': return s.e ? `return ${exprText(s.e)}` : 'return';
    case 'for': return `for ${s.name} in ${exprText(s.a)} .. ${exprText(s.b)}`;
    case 'if': return s.arms.map((a, i) => `${i ? 'elif' : 'if'} ${exprText(a.e)}`).join('; ');
    case 'note': return `note ${s.text}`;
    default: return s.k;
  }
}

function rows(body: Stmt[], parent?: string, arm?: number): Row[] {
  return body.flatMap(s => {
    const row: Row = { node: s.id, line: s.line, column: s.column, kind: s.k, text: rowText(s), parent, arm };
    if (s.k === 'if') return [row, ...s.arms.flatMap((a, i) => rows(a.body, s.id, i)), ...s.other ? rows(s.other.body, s.id, s.arms.length) : []];
    return s.k === 'while' || s.k === 'for' ? [row, ...rows(s.body, s.id)] : [row];
  });
}

function wires(f: Fn): Wire[] {
  const out: Wire[] = [];
  walkBody(f.body, s => { if (s.k === 'set' && s.local) out.push({ from: s.id, to: s.local.key }); }, e => {
    if (e.k === 'name' && e.local) out.push({ from: e.local.key, to: e.id });
    if (e.k === 'name' && e.fn && e.fn !== 'print') out.push({ from: `${e.fn}#0`, to: e.id });
  });
  return out;
}

export function report(c: Checked): Report {
  const spot = (node: string): Spot => ({ node, line: c.places.get(node)!.line, column: c.places.get(node)!.column });
  const names = new Map<string, string>();
  for (const [id, p] of c.places) if ('name' in p && !('fn' in p)) names.set(id, String(p.name));
  const owner = (i: Instance) => i.fn?.id ?? i.lambda!.id;
  const uses = (id: string): Use[] => c.instances.filter(i => owner(i) === id).map(i => ({
    id: `i${i.no}`, args: i.args.map(typeName), result: typeName(i.result),
    places: [...i.types].sort((a, b) => compareNodes(a[0], b[0])).map(([node, t]) => ({ node, name: names.get(node), type: typeName(t) })),
    calls: [...i.calls].sort((a, b) => compareNodes(a[0], b[0])).map(([node, t]) => ({ node, to: t.print ? 'print' as const : { node: owner(t.to), id: `i${t.to.no}` } })),
  }));
  const lambdas = [...new Set(c.instances.filter(i => i.lambda).map(i => i.lambda!.id))];
  return {
    unit: c.unit.name,
    functions: c.functions.map(f => ({
      name: f.fn.name, node: f.fn.id, params: f.fn.params.map((p, i) => ({ name: p.name, node: p.id, type: f.params[i] })), result: f.result, ok: !f.bad,
      lines: rows(f.fn.body), wires: wires(f.fn),
      needs: f.needs.map(n => ({ ...spot(n.node), text: n.text, trail: n.trail })), places: f.places.map(p => ({ ...p, ...spot(p.node) })), instances: uses(f.fn.id),
    })),
    lambdas: lambdas.map(node => ({ ...spot(node), instances: uses(node) })),
    errors: c.errors.map(e => ({ code: e.code, text: e.text, node: e.node, line: e.line, column: e.column, trail: e.trail.map(spot), causes: e.causes.map(spot) })),
  };
}
