/**
 * Finished types to C++.
 *
 * One C++ function is printed for each instance, with every type written and a name of its own, so
 * that C++ neither deduces a type nor chooses a function. Only the forms of language.md 11.6 are
 * used; rt/atto.h has the rest.
 *
 * Order
 * =====
 * C++ leaves the order of operands open. An expression is therefore built together with a list of
 * lines that must run before it. If a later operand has an effect, an earlier one that has an effect
 * too gets a name first. `&&`, `||` and `?:` become an `if` when an arm needs such lines. An effect
 * is to print, to stop the program, or not to end; `Effects` finds it through calls.
 *
 * A part that stands deep inside an expression gets a name too, because compilers limit how deep
 * parentheses may go. `LEVELS` is far below their limits.
 *
 * Programs that do not end
 * ========================
 * C++ may assume that every loop ends or has an effect, and removes what breaks this. `atto::turn()`
 * is such an effect. It stands in every `while` and in every instance that can call itself.
 *
 * Names
 * =====
 * A name of the person gets the ending `_v`, a unit `atto_unit_` in front (`u_int` is a type of system headers), an instance of a function `_i1`, of a
 * lambda `_c1`, a struct `_t1`. So no atto name can meet a word, a macro or a library name of C++, and
 * no two kinds of names can meet each other.
 *
 * `Forms` holds the forms that protect against C++. The tests replace one at a time and expect
 * to notice.
 */
import { bits, isFraction, isWhole, range, showFraction, toFraction, type Exact } from './number.ts';
import type { Checked, Instance, Target } from './check.ts';
import { makeType, type Type } from './solve.ts';
import type { Expr, Lambda, Local, Stmt } from './syntax.ts';

const SCALAR: Record<string, string> = { f32: 'float', f64: 'double', bool: 'bool', void: 'void' };
const NAMED: Record<string, string> = { '+': 'add', '-': 'sub', '*': 'mul', '/': 'div', '%': 'rem' };

const space = (unit: string): string => unit.split('/').map(p => 'atto_unit_' + p).join('::');
export const scalar = (t: string): string => SCALAR[t] ?? `std::${t[0] === 'u' ? 'u' : ''}int${bits(t)}_t`;

export class Forms {
  whole(op: string, a: string, b: string, place: string, _t: string): string {
    return `atto::${NAMED[op]}(${a}, ${b}${op === '/' || op === '%' ? `, "${place}"` : ''})`;
  }
  fraction(op: string, a: string, b: string): string { return `atto::${NAMED[op]}(${a}, ${b})`; }
  negate(a: string, _t: string): string { return `atto::neg(${a})`; }
  convert(a: string, from: string, to: string): string {
    return isWhole(to) && isFraction(from) ? `atto::to_int<${scalar(to)}>(${a})` : `static_cast<${scalar(to)}>(${a})`;
  }
  turn(): string[] { return ['atto::turn();']; }
  /** Whether operand `i` needs a name, given which operands have an effect. */
  name(effects: boolean[], i: number): boolean { return effects[i] && effects.slice(i + 1).some(e => e); }
  number(x: Exact, t: string): string {
    if (isFraction(t)) {
      let s = showFraction(toFraction(x, t), t);
      if (!/[.e]/.test(s)) s += '.0';
      if (t === 'f32') s += 'f';
      return x.n < 0n ? `(${s})` : s;
    }
    if (x.n < 0n && x.n === range(t)[0]) return `std::numeric_limits<${scalar(t)}>::min()`;
    if (t === 's32') return x.n < 0n ? `(${x.n})` : `${x.n}`;
    return `${scalar(t)}{${x.n}${t[0] === 'u' ? 'u' : ''}}`;
  }
}

const LEVELS = 40;

class Effects {
  known = new Map<Instance, boolean>(); loops = new Set<Instance>();
  constructor(c: Checked) {
    const calls = (i: Instance) => [...i.calls.values()].flatMap(t => t.print ? [] : [t.to]);
    const again = (i: Instance) => {
      const seen = new Set<Instance>(), todo = calls(i);
      while (todo.length) {
        const x = todo.pop()!;
        if (!seen.has(x)) {
          seen.add(x);
          todo.push(...calls(x));
        }
      }
      return seen.has(i);
    };
    for (const i of c.instances) {
      if (again(i)) this.loops.add(i);
      this.known.set(i, this.loops.has(i) || (i.fn ? this.block(i.fn.body, i) : this.of(i.lambda!.body, i)));
    }
    for (let moved = true; moved;) {
      moved = false;
      for (const i of c.instances) if (!this.known.get(i) && calls(i).some(x => this.known.get(x))) {
        this.known.set(i, true);
        moved = true;
      }
    }
  }
  /** Whether the step can stop the program: a whole number divided by anything but a written number that is not 0. */
  divides(op: string, b: Expr, i: Instance): boolean {
    return (op[0] === '/' || op[0] === '%') && isWhole(i.types.get(b.id)!.head) && !b.exact?.n;
  }
  of(e: Expr, i: Instance): boolean {
    if (e.exact) return false;
    switch (e.k) {
      case 'paren': case 'neg': case 'not': case 'some': case 'to': return this.of(e.a, i);
      case 'binary': return this.divides(e.op, e.b, i) || this.of(e.a, i) || this.of(e.b, i);
      case 'choice': return this.of(e.c, i) || this.of(e.a, i) || this.of(e.b, i);
      case 'call': {
        const t = i.calls.get(e.id)!;
        return t.print || !!this.known.get(t.to) || this.of(e.f, i) || e.args.some(a => this.of(a, i));
      }
      default: return false;
    }
  }
  block(body: Stmt[], i: Instance): boolean { return body.some(s => this.stmt(s, i)); }
  stmt(s: Stmt, i: Instance): boolean {
    switch (s.k) {
      case 'let': case 'var': return s.local!.kind !== 'number' && this.of(s.e, i);
      case 'set': return this.of(s.e, i) || this.divides(s.op, s.e, i);
      case 'do': return this.of(s.e, i);
      case 'return': return !!s.e && this.of(s.e, i);
      case 'while': return true;
      case 'for': return this.of(s.a, i) || this.of(s.b, i) || this.block(s.body, i);
      case 'if': return s.arms.some(a => this.of(a.e, i) || this.block(a.body, i)) || !!s.other && this.block(s.other.body, i);
      default: return false;
    }
  }
}

function parts(e: Expr): Expr[] {
  switch (e.k) {
    case 'paren': case 'neg': case 'not': case 'some': case 'to': return [e.a];
    case 'binary': return [e.a, e.b];
    case 'choice': return [e.c, e.a, e.b];
    case 'call': return [e.f, ...e.args];
    default: return [];
  }
}

const indent = (lines: string[]) => lines.map(l => '    ' + l);

class Generator {
  c: Checked; forms: Forms; checked: boolean; effects: Effects; structs = new Map<string, string>(); structText: string[] = [];
  heads: string[] = []; bodies: string[] = []; space: string; i!: Instance; temps = 0; levels = new Map<string, number>();

  constructor(c: Checked, forms: Forms, checked: boolean) {
    this.c = c;
    this.forms = forms;
    this.checked = checked;
    this.effects = new Effects(c);
    this.space = space(c.unit.name);
  }
  lambdaName(l: { id: string }): string { return l.id.replace('#', '_l'); }
  name(i: Instance): string { return i.fn ? `${i.fn.name}_i${i.no}` : `${this.lambdaName(i.lambda!)}_c${i.no}`; }
  type(t: Type): string {
    if (t.head === 'option') return `atto::option<${this.type(t.of[0])}>`;
    if (!/^(fn|in|lambda|print)\b/.test(t.head)) return scalar(t.head);
    const seen = this.structs.get(t.key);
    if (seen) return seen;
    const l = t.head.startsWith('lambda:') ? this.lambda(t.head.slice(7)) : null;
    const fields = l ? l.copies.map((c, n) => `${this.type(t.of[n])} ${c.name}_v;`) : [];
    const base = l ? this.lambdaName(l) : t.head.replace(/^(fn|in):/, '');
    const name = `${base}_t${this.structs.size + 1}`;
    this.structs.set(t.key, name);
    this.structText.push(fields.length ? `struct ${name} {\n${indent(fields).join('\n')}\n};` : `struct ${name} {};`);
    return name;
  }
  lambda(id: string): Lambda { return this.c.places.get(id) as unknown as Lambda; }
  of(e: Expr): Type { return this.i.types.get(e.id)!; }
  temp(type: string, value: string | null, out: string[], fixed = true): string {
    const name = `t${++this.temps}`;
    out.push(`${fixed ? 'const ' : ''}${type} ${name}${value === null ? '' : ` = ${value}`};`);
    return name;
  }
  expr(e: Expr, out: string[]): string {
    let s = this.raw(e, out);
    const t = this.of(e), below = e.exact ? [] : parts(e).map(x => this.levels.get(x.id) ?? 0), level = 1 + Math.max(0, ...below);
    if (this.checked && t.head !== 'void') s = `atto::is<${this.type(t)}>(${s})`;
    this.levels.set(e.id, level < LEVELS || t.head === 'void' ? level : 0);
    return level < LEVELS || t.head === 'void' ? s : this.temp(this.type(t), s, out);
  }
  operands(es: Expr[], out: string[]): string[] {
    const effects = es.map(e => this.effects.of(e, this.i));
    return es.map((e, i) => {
      const s = this.expr(e, out);
      return this.forms.name(effects, i) ? this.temp(this.type(this.of(e)), s, out) : s;
    });
  }
  local(l: Local): string { return this.i.lambda?.copies.includes(l) ? `self.${l.name}_v` : `${l.name}_v`; }
  raw(e: Expr, out: string[]): string {
    const t = this.of(e);
    if (e.exact) return this.forms.number(e.exact, t.head);
    switch (e.k) {
      case 'bool': return String(e.value);
      case 'name': return e.local ? this.local(e.local) : `${this.type(t)}{}`;
      case 'pin': return `p${e.n}`;
      case 'paren': return this.expr(e.a, out);
      case 'neg': return this.forms.negate(this.expr(e.a, out), t.head);
      case 'not': return `(!${this.expr(e.a, out)})`;
      case 'some': return `atto::some<${this.type(t.of[0])}>(${this.expr(e.a, out)})`;
      case 'none': return `atto::none<${this.type(t.of[0])}>()`;
      case 'to': return this.forms.convert(this.expr(e.a, out), this.of(e.a).head, t.head);
      case 'lambda': return `${this.type(t)}{${e.copies.map(l => this.local(l)).join(', ')}}`;
      case 'choice': {
        const c = this.expr(e.c, out), x: string[] = [], y: string[] = [], a = this.expr(e.a, x), b = this.expr(e.b, y);
        if (!x.length && !y.length) return `(${c} ? ${a} : ${b})`;
        return this.either(this.type(t), c, x, a, y, b, out);
      }
      case 'binary': {
        if (e.op === '&&' || e.op === '||') {
          const a = this.expr(e.a, out), x: string[] = [], b = this.expr(e.b, x);
          if (!x.length) return `(${a} ${e.op} ${b})`;
          return e.op === '&&' ? this.either('bool', a, x, b, [], 'false', out) : this.either('bool', a, [], 'true', x, b, out);
        }
        const [a, b] = this.operands([e.a, e.b], out), s = this.of(e.a);
        if ('+-*/%'.includes(e.op)) return isWhole(t.head) ? this.forms.whole(e.op, a, b, `${this.c.unit.name}:${e.line}`, t.head) : this.forms.fraction(e.op, a, b);
        if (s.head === 'option' || this.of(e.b).head === 'option') return `${e.op === '!=' ? '!' : ''}atto::equal(${a}, ${b})`;
        return `(${a} ${e.op} ${b})`;
      }
      case 'call': return this.call(e, this.i.calls.get(e.id)!, out);
    }
    throw new Error(`the generator met ${e.k}`);
  }
  either(type: string, c: string, x: string[], a: string, y: string[], b: string, out: string[]): string {
    if (type === 'void') throw new Error('an arm without a value');
    const lines: string[] = [], n = `t${++this.temps}`;
    lines.push(`const ${type} ${n} = [&]() -> ${type} {`, ...indent([`if (${c}) {`, ...indent([...x, `return ${a};`]), '} else {', ...indent([...y, `return ${b};`]), '}']), '}();');
    out.push(...lines);
    return n;
  }
  call(e: Expr & { k: 'call' }, to: Target, out: string[]): string {
    const direct = e.f.k === 'name' && !e.f.local;
    const [f, ...args] = direct ? ['', ...this.operands(e.args, out)] : this.operands([e.f, ...e.args], out);
    if (!to.print && to.to.lambda) args.unshift(f);
    else if (!direct && this.effects.of(e.f, this.i)) out.push(`static_cast<void>(${f});`);
    if (to.print) return `atto::print(${args[0]})`;
    return `::${this.space}::${this.name(to.to)}(${args.join(', ')})`;
  }
  block(body: Stmt[]): string[] {
    const out: string[] = [];
    for (const s of body) this.stmt(s, out);
    return out;
  }
  stmt(s: Stmt, out: string[]): void {
    switch (s.k) {
      case 'let': case 'var':
        if (s.local!.kind === 'number') return;
        out.push(`[[maybe_unused]] ${s.k === 'let' ? 'const ' : ''}${this.type(this.i.types.get(s.id)!)} ${s.name}_v = ${this.expr(s.e, out)};`);
        return;
      case 'set': {
        const v = this.expr(s.e, out), n = `${s.name}_v`, t = this.i.types.get(s.local!.key)!.head;
        if (s.op === '=') out.push(`${n} = ${v};`);
        else out.push(`${n} = ${isWhole(t) ? this.forms.whole(s.op[0], n, v, `${this.c.unit.name}:${s.line}`, t) : this.forms.fraction(s.op[0], n, v)};`);
        return;
      }
      case 'do': {
        const v = this.expr(s.e, out);
        out.push(this.of(s.e).head === 'void' ? `${v};` : `static_cast<void>(${v});`);
        return;
      }
      case 'return': out.push(s.e ? `return ${this.expr(s.e, out)};` : 'return;'); return;
      case 'break': case 'continue': out.push(`${s.k};`); return;
      case 'if': return this.choose(s, out);
      case 'while': {
        const before: string[] = [], c = s.e.k === 'bool' ? String(s.e.value) : this.expr(s.e, before);
        if (before.length) out.push('while (true) {', ...indent([...this.forms.turn(), ...before, `if (!${c}) break;`, ...this.block(s.body)]), '}');
        else out.push(`while (${c}) {`, ...indent([...this.forms.turn(), ...this.block(s.body)]), '}');
        return;
      }
      case 'for': {
        const t = this.type(this.i.types.get(s.id)!), [a, b] = this.operands([s.a, s.b], out);
        const first = this.temp(t, a, out), last = this.temp(t, b, out), n = `t${++this.temps}`;
        out.push(`for (${t} ${n} = ${first}; ${n} < ${last}; ${n} = ${this.forms.whole('+', n, `static_cast<${t}>(1)`, '', t)}) {`,
          ...indent([`[[maybe_unused]] const ${t} ${s.name}_v = ${n};`, ...this.block(s.body)]), '}');
        return;
      }
    }
  }
  /** A flat chain. If a later condition needs lines of its own, all conditions are asked first and give the number of the arm. */
  choose(s: Stmt & { k: 'if' }, out: string[]): void {
    const asked = s.arms.map((a, n) => {
      const lines = n ? [] : out;
      return { c: this.expr(a.e, lines), lines };
    });
    let conditions = asked.map(a => a.c);
    if (asked.some((a, n) => n && a.lines.length)) {
      const n = `t${++this.temps}`;
      out.push(`const int ${n} = [&]() -> int {`, ...indent(asked.flatMap((a, i) => [...i ? a.lines : [], `if (${a.c}) return ${i};`])), `    return ${asked.length};`, '}();');
      conditions = asked.map((_, i) => `${n} == ${i}`);
    }
    s.arms.forEach((a, n) => out.push(`${n ? '} else ' : ''}if (${conditions[n]}) {`, ...indent(this.block(a.body))));
    if (s.other) out.push('} else {', ...indent(this.block(s.other.body)));
    out.push('}');
  }
  instance(i: Instance): void {
    this.i = i;
    this.temps = 0;
    this.levels.clear();
    const names = i.fn?.params ?? i.lambda!.params;
    const params = i.args.map((t, n) => `[[maybe_unused]] ${this.type(t)} ${names ? names[n].name + '_v' : `p${n}`}`);
    if (i.lambda) params.unshift(`[[maybe_unused]] ${this.type(makeType(`lambda:${i.lambda!.id}`, i.inside))} self`);
    const head = `${this.type(i.result)} ${this.name(i)}(${params.join(', ')})`;
    this.heads.push(head.replaceAll('[[maybe_unused]] ', '') + ';');
    let lines: string[];
    if (i.fn) lines = this.block(i.fn.body);
    else {
      lines = [];
      const v = this.expr(i.lambda!.body, lines);
      lines.push(i.result.head === 'void' ? `${v};` : `return ${v};`);
    }
    if (this.effects.loops.has(i)) lines.unshift(...this.forms.turn());
    this.bodies.push(`${head} {\n${indent(lines).join('\n')}\n}`);
  }
  run(): string {
    this.c.instances.forEach(i => this.instance(i));
    return [`namespace ${this.space} {`, ...this.structText, this.heads.join('\n'), ...this.bodies, `}  // namespace ${this.space}`].join('\n\n') + '\n';
  }
}

export interface Options { forms?: Forms; checked?: boolean }

/** The functions of a program, without `#include` and without `main`. */
export function functions(c: Checked, o: Options = {}): string {
  if (c.errors.length) throw new Error('only a program without errors becomes C++');
  return new Generator(c, o.forms ?? new Forms(), !!o.checked).run();
}

export function call(c: Checked): string {
  const main = `::${space(c.unit.name)}::main_i1()`;
  return c.main!.result.head === 'void' ? `${main};` : `static_cast<void>(${main});`;
}

export function program(c: Checked, o: Options = {}): string {
  const text = `// Generated from atto. Do not edit.\n#include "atto.h"\n\n${functions(c, o)}`;
  return c.main ? `${text}\nint main() {\n    ${call(c)}\n    return 0;\n}\n` : text;
}
