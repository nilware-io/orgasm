/**
 * The one printer of atto text. People, tools and the canvas write files through `format`.
 *
 * One space stands between tokens where the examples of language.md have one. Parentheses and the
 * spelling of numbers and types stay as they were written. Reading the result gives the same tree,
 * and printing it again the same bytes.
 */
import type { Expr, Fn, Param, Stmt, TypeText, Unit } from './syntax.ts';

export const typeText = (t: TypeText): string => t.of ? `${t.name}<${typeText(t.of)}>` : t.name;

const params = (all: Param[]): string => all.map(p => `${p.type ? typeText(p.type) + ' ' : ''}${p.name}`).join(', ');

/** An expression as pieces of text and the expressions between them. */
function pieces(e: Expr): (string | Expr)[] {
  switch (e.k) {
    case 'number': return [e.text];
    case 'bool': return [String(e.value)];
    case 'name': return [e.name];
    case 'pin': return [`$${e.n}`];
    case 'paren': return ['(', e.a, ')'];
    case 'neg': return ['-', e.a];
    case 'not': return ['!', e.a];
    case 'some': return ['some(', e.a, ')'];
    case 'none': return ['none'];
    case 'binary': return [e.a, ` ${e.op} `, e.b];
    case 'choice': return [e.c, ' ? ', e.a, ' : ', e.b];
    case 'call': return [e.f, '(', ...e.args.flatMap((a, i) => i ? [', ', a] : [a]), ')'];
    case 'to': return [`to<${typeText(e.type)}>(`, e.a, ')'];
    case 'lambda': return [`\${ ${e.params ? params(e.params) + ' -> ' : ''}`, e.body, ' }'];
  }
}
/** `seen` gets each expression with its place in the text, the inner ones first. The text begins at `at`. */
export function exprText(e: Expr, seen?: (e: Expr, from: number, to: number) => void, at = 0): string {
  let out = '';
  for (const p of pieces(e)) out += typeof p === 'string' ? p : exprText(p, seen, at + out.length);
  seen?.(e, at, at + out.length);
  return out;
}

const mark = (tag?: string) => tag ? `@${tag}` : '';

function block(body: Stmt[], depth: number): string {
  const pad = '  '.repeat(depth);
  return body.map(s => {
    const t = mark(s.tag), typed = (x: { type?: TypeText }) => x.type ? typeText(x.type) + ' ' : '';
    switch (s.k) {
      case 'let': case 'var': return `${pad}${s.k}${t} ${typed(s)}${s.name} = ${exprText(s.e)}\n`;
      case 'set': return `${pad}${s.name} ${s.op} ${exprText(s.e)}\n`;
      case 'do': return `${pad}do${t} ${exprText(s.e)}\n`;
      case 'return': return `${pad}return${t}${s.e ? ' ' + exprText(s.e) : ''}\n`;
      case 'break': case 'continue': return `${pad}${s.k}${t}\n`;
      case 'note': return `${pad}note${t}${s.text ? ' ' + s.text : ''}\n`;
      case 'bad': return `${s.text ? `${pad}${s.text}\n` : ''}${block(s.body, depth + 1)}`;
      case 'while': return `${pad}while${t} ${exprText(s.e)}\n${block(s.body, depth + 1)}`;
      case 'for': return `${pad}for${t} ${s.name} in ${exprText(s.a)} .. ${exprText(s.b)}\n${block(s.body, depth + 1)}`;
      case 'if': return s.arms.map((a, i) =>
        `${pad}${i ? 'elif' : 'if'}${i ? mark(a.tag) : t} ${exprText(a.e)}\n${block(a.body, depth + 1)}`).join('')
        + (s.other ? `${pad}else${mark(s.other.tag)}\n${block(s.other.body, depth + 1)}` : '');
    }
  }).join('');
}

function fnText(f: Fn): string {
  return `fn${mark(f.tag)} ${f.result ? typeText(f.result) + ' ' : ''}${f.name}${f.types.length ? `<${f.types.join(', ')}>` : ''}(${params(f.params)})\n`
    + block(f.body, 1);
}

export function format(unit: Unit): string {
  return `atto core 1\nunit ${unit.name}\n\n${unit.fns.map(fnText).join('\n')}`;
}
