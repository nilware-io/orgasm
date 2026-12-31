/**
 * Reads the finished types of a program and checks every rule of language.md 4 and 11 on them, from
 * the text alone. It has no classes, no questions and no order; it only compares types that are
 * already there. So it says whether an accepted program is right, not how it was found.
 */
import { ARITH, fits, isFraction, isNumber, isWhole } from '../src/number.ts';
import type { Checked, Instance } from '../src/check.ts';
import { makeType, type Type } from '../src/solve.ts';
import { ALIAS, type Expr, type Stmt, type TypeText } from '../src/syntax.ts';

const gives = (op: string, t: string): boolean => op === '/' ? isFraction(t) : op === '%' || op === 'div' ? isWhole(t) : isNumber(t);

export function verify(c: Checked): string[] {
  const wrong: string[] = [];
  for (const i of c.instances) {
    const fail = (id: string, text: string) => { wrong.push(`${i.key} ${id}: ${text}`); };
    const T = (id: string): Type => i.types.get(id) ?? (fail(id, 'no type'), makeType('?'));
    const same = (id: string, a: Type, b: Type) => { if (a.key !== b.key) fail(id, `${a.key} is not ${b.key}`); };
    const has = (id: string, t: Type, head: string) => { if (t.head !== head) fail(id, `${t.key} is not ${head}`); };
    const written = (t: TypeText, x: Type, id: string): void => {
      if (t.of) return has(id, x, 'option'), written(t.of, x.of[0], id);
      if (!/^[A-Z]/.test(t.name)) has(id, x, ALIAS[t.name] ?? t.name);
      else if (i.fn) same(id, x, i.binding[slot(i, t.name)]);
      else same(id, x, i.inside[i.lambda!.copies.length + i.lambda!.types.indexOf(t.name)]);
    };
    const slot = (i: Instance, name: string) => c.functions.find(f => f.fn === i.fn)!.summary.slots.findIndex(s => s.fn === i.fn!.name && s.kind === 'type' && s.name === name);
    const expr = (e: Expr): Type => {
      const t = T(e.id);
      if (/_|\?/.test(t.key) && !t.head.match(/^(in|lambda):/)) fail(e.id, `not finished: ${t.key}`);
      if (e.exact) {
        if (!fits(e.exact, t.head)) fail(e.id, `does not fit ${t.key}`);
        return t;
      }
      switch (e.k) {
        case 'bool': has(e.id, t, 'bool'); break;
        case 'paren': same(e.id, t, expr(e.a)); break;
        case 'neg': same(e.id, t, expr(e.a)); if (!isNumber(t.head)) fail(e.id, 'no number'); break;
        case 'not': has(e.id, expr(e.a), 'bool'); has(e.id, t, 'bool'); break;
        case 'some': has(e.id, t, 'option'); same(e.id, t.of[0], expr(e.a)); break;
        case 'none': has(e.id, t, 'option'); break;
        case 'pin': same(e.id, t, i.args[e.n]); break;
        case 'name':
          if (e.local) same(e.id, t, i.lambda?.copies.includes(e.local) ? i.inside[i.lambda.copies.indexOf(e.local)] : T(e.local.key));
          break;
        case 'choice': has(e.id, expr(e.c), 'bool'); same(e.id, t, expr(e.a)); same(e.id, t, expr(e.b)); break;
        case 'to':
          written(e.type, t, e.id);
          if (!isNumber(expr(e.a).head) || !isNumber(t.head)) fail(e.id, 'converts no numbers');
          break;
        case 'binary': {
          const a = expr(e.a), b = expr(e.b);
          if (e.op === '&&' || e.op === '||') {
            [a, b, t].forEach(x => has(e.id, x, 'bool'));
          } else if (ARITH.includes(e.op)) {
            same(e.id, a, b);
            same(e.id, a, t);
            if (!gives(e.op, t.head)) fail(e.id, `${t.key} has no ${e.op}`);
          } else {
            has(e.id, t, 'bool');
            const equal = e.op === '==' || e.op === '!=', option = a.head === 'option' || b.head === 'option';
            const [x, y] = option && equal ? [a, b].map(x => x.head === 'option' ? x.of[0] : x) : [a, b];
            same(e.id, x, y);
            if (!isNumber(x.head) && !(equal && x.head === 'bool')) fail(e.id, `${x.key} has no ${e.op}`);
          }
          break;
        }
        case 'call': {
          const args = e.args.map(expr), to = i.calls.get(e.id);
          expr(e.f);
          if (!to) fail(e.id, 'calls nothing');
          else if (to.print) {
            has(e.id, t, 'void');
            if (args.length !== 1 || !(isNumber(args[0].head) || args[0].head === 'bool')) fail(e.id, 'print');
          } else {
            if (args.length !== to.to.args.length) fail(e.id, 'count');
            args.forEach((a, n) => same(e.id, a, to.to.args[n]));
            same(e.id, t, to.to.result);
          }
          break;
        }
        case 'lambda': e.copies.forEach((l, n) => same(e.id, t.of[n], i.lambda?.copies.includes(l) ? i.inside[i.lambda.copies.indexOf(l)] : T(l.key))); break;
      }
      return t;
    };
    const value = (e: Expr): Type => {
      const t = expr(e);
      if (t.head === 'void') fail(e.id, 'no value');
      return t;
    };
    const stmt = (s: Stmt): void => {
      switch (s.k) {
        case 'let': case 'var':
          if (s.local!.kind === 'number') return;
          if (s.type) written(s.type, T(s.id), s.id);
          return same(s.id, T(s.id), value(s.e));
        case 'set':
          if (s.op !== '=' && !gives(s.op.slice(0, -1), T(s.local!.key).head)) fail(s.id, `no ${s.op}`);
          return same(s.id, T(s.local!.key), value(s.e));
        case 'do': expr(s.e); return;
        case 'return': return s.e ? same(s.id, i.result, value(s.e)) : has(s.id, i.result, 'void');
        case 'if':
          s.arms.forEach(a => {
            has(s.id, expr(a.e), 'bool');
            a.body.forEach(stmt);
          });
          return s.other?.body.forEach(stmt);
        case 'while': has(s.id, expr(s.e), 'bool'); return s.body.forEach(stmt);
        case 'for':
          same(s.id, T(s.id), expr(s.a));
          same(s.id, T(s.id), expr(s.b));
          if (!isWhole(T(s.id).head)) fail(s.id, 'not whole');
          return s.body.forEach(stmt);
      }
    };
    if (i.fn) {
      i.fn.params.forEach((p, n) => {
        same(p.id, T(p.id), i.args[n]);
        if (p.type) written(p.type, i.args[n], p.id);
      });
      if (i.fn.result) written(i.fn.result, i.result, i.fn.id);
      i.fn.body.forEach(stmt);
    } else {
      i.lambda!.params?.forEach((p, n) => {
        same(p.id, T(p.id), i.args[n]);
        if (p.type) written(p.type, i.args[n], p.id);
      });
      same(i.lambda!.id, expr(i.lambda!.body), i.result);
    }
  }
  return wrong;
}
