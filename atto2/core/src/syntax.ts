/**
 * The text of the core: tree, and reader.
 *
 * A file is a list of functions; a function is a list of lines; a line holds an expression as text.
 * Depth is two spaces per level. The reader works line by line: `Lines` splits the text and knows
 * the depth of each line, `Reader` reads one line as tokens.
 *
 * Errors
 * ------
 * A line that cannot be read becomes a line of the kind `bad`, with its text and the lines below it, and
 * the reader goes on. Each such line has one error. The function has `broken` set, so that its callers are checked without a
 * second error. Only a header that cannot be read takes its function out of the tree. So a view can draw a program while a person types.
 *
 * Places
 * ------
 * Every node gets `id`: the name of its function, `#`, and its number in the function, counted in
 * the order of the text. So it does not depend on the order of the functions in the file. An id
 * that a person wrote, `let@k3f9`, is kept in `tag` and has no effect here.
 *
 * language.md 11.1. The names that are resolved into the tree are written by names.ts.
 */
import type { Exact } from './number.ts';

export interface Place { id: string; line: number; column: number }

export interface TypeText extends Place { name: string; of?: TypeText }

/** What a name stands for. `number` is a `let` of numbers only, language.md 11.2. */
export interface Local { kind: 'let' | 'var' | 'param' | 'for' | 'number'; name: string; key: string; value?: Exact }

export type Expr = Place & { exact?: Exact } & (
  | { k: 'number'; text: string }
  | { k: 'bool'; value: boolean }
  | { k: 'name'; name: string; local?: Local; fn?: string; bad?: boolean }
  | { k: 'pin'; n: number; bad?: string }
  | { k: 'paren'; a: Expr }
  | { k: 'neg' | 'not' | 'some'; a: Expr }
  | { k: 'none' }
  | { k: 'binary'; op: string; a: Expr; b: Expr }
  | { k: 'choice'; c: Expr; a: Expr; b: Expr }
  | { k: 'call'; f: Expr; args: Expr[] }
  | { k: 'to'; type: TypeText; a: Expr }
  | Lambda);

/** `params` are the names it gives its values; without them it uses `$0 .. $9`. `pins` counts either. */
export interface LambdaBody { k: 'lambda'; params?: Param[]; body: Expr; pins: number; copies: Local[]; types: string[]; calls: Set<string>; owner: string }
export type Lambda = Place & { exact?: Exact } & LambdaBody;

export interface Arm { tag?: string; e: Expr; body: Stmt[] }

export type Stmt = Place & { tag?: string } & (
  | { k: 'let' | 'var'; type?: TypeText; name: string; e: Expr; local?: Local }
  | { k: 'set'; name: string; op: string; e: Expr; local?: Local }
  | { k: 'do'; e: Expr }
  | { k: 'return'; e?: Expr }
  | { k: 'break' | 'continue' }
  | { k: 'if'; arms: Arm[]; other?: { tag?: string; body: Stmt[] } }
  | { k: 'while'; e: Expr; body: Stmt[] }
  | { k: 'for'; name: string; a: Expr; b: Expr; body: Stmt[]; local?: Local }
  | { k: 'note'; text: string }
  | { k: 'bad'; text: string; body: Stmt[]; word?: 'let' | 'var'; name?: string; local?: Local });

export interface Param extends Place { type?: TypeText; name: string; local?: Local }

export interface Fn extends Place {
  tag?: string; name: string; result?: TypeText; types: string[]; params: Param[]; body: Stmt[];
  broken: boolean; mentions: Set<string>;
}

export interface Fault { code: string; text: string; node: string; line: number; column: number }

export interface Unit { name: string; fns: Fn[]; errors: Fault[] }

export const SCALAR = ['s8', 's16', 's32', 's64', 'u8', 'u16', 'u32', 'u64', 'f32', 'f64', 'bool'];
/** Without a prototype: a program may write `constructor` where a type stands. */
export const ALIAS: Record<string, string> = Object.assign(Object.create(null), { int: 's32', float: 'f32' });
const WORDS = new Set([...SCALAR, ...Object.keys(ALIAS), 'void', 'option', 'fn', 'let', 'var', 'do', 'return', 'break',
  'continue', 'if', 'elif', 'else', 'while', 'for', 'in', 'note', 'true', 'false', 'to', 'some', 'none', 'print', 'div']);

interface Token { t: 'number' | 'name' | 'mark' | 'tag' | 'end'; v: string; at: number }
class SyntaxFault extends Error {
  line: number; column: number; code: string;
  constructor(text: string, line: number, column: number, code = 'syntax') {
    super(text);
    this.code = code;
    this.line = line;
    this.column = column;
  }
}

const TOKEN = /0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z0-9_]*|@[0-9a-z]+|\$\{|\$\d|\|\||&&|->|[=!<>+\-*/%]=|\.\.|[-+*/%<>=!?:(),{}]/y;

function tokens(text: string, from: number, line: number): Token[] {
  const out: Token[] = [];
  for (let at = from; ;) {
    while (text[at] === ' ') at++;
    if (at >= text.length) return [...out, { t: 'end', v: 'the end of the line', at }];
    TOKEN.lastIndex = at;
    const v = TOKEN.exec(text)?.[0];
    if (!v) throw new SyntaxFault(`\`${text[at]}\` is not part of atto`, line, at + 1);
    const t = /^\d/.test(v) ? 'number' : /^[A-Za-z_]/.test(v) ? 'name' : v[0] === '@' ? 'tag' : 'mark';
    at += v.length;
    if (t === 'number' && /[A-Za-z0-9_]/.test(text[at] ?? '')) throw new SyntaxFault('a number ends in letters', line, at + 1);
    out.push({ t, v, at: at - v.length });
  }
}

/**
 * How deep expressions and blocks may stand inside each other in the text, and how many levels the tree of an expression may have. In
 * `a + b + c` each operator is one more level. C++ compilers have such limits too, and a browser has little room for calls.
 */
export const NESTED = 50;
export const LEVELS = 250;

interface Line { depth: number; text: string; line: number }

class Reader {
  toks: Token[]; i = 0; line: Line; pins: number[] = []; depth = 0;
  constructor(line: Line) {
    this.line = line;
    this.toks = tokens(line.text, line.depth * 2, line.line);
  }
  get now() { return this.toks[this.i]; }
  fail(text: string, t = this.now): never { throw new SyntaxFault(text, this.line.line, t.at + 1); }
  is(v: string) { return this.now.v === v && this.now.t !== 'end'; }
  eat(v: string) { return this.is(v) ? this.toks[this.i++] : null; }
  need(v: string) { return this.eat(v) ?? this.fail(`expected \`${v}\`, found ${this.now.t === 'end' ? '' : '`'}${this.now.v}${this.now.t === 'end' ? '' : '`'}`); }
  place(t = this.now): Place { return { id: '', line: this.line.line, column: t.at + 1 }; }
  end() { if (this.now.t !== 'end') this.fail(`\`${this.now.v}\` is left over`); }
  tag(): string | undefined {
    if (this.now.t !== 'tag') return undefined;
    if (this.now.v.length < 5) this.fail('an id has at least 4 letters or digits');
    return this.toks[this.i++].v.slice(1);
  }
  name(): string {
    const { t, v } = this.now;
    if (t !== 'name' || !/^[a-z_]/.test(v)) this.fail('expected a name that starts with a small letter');
    if (WORDS.has(v)) this.fail(`\`${v}\` is a word of atto and cannot be a name`);
    this.i++;
    return v;
  }
  typeName(): string {
    if (this.now.t !== 'name' || !/^[A-Z][A-Za-z0-9]*$/.test(this.now.v)) this.fail('expected a type name that starts with a capital letter');
    return this.toks[this.i++].v;
  }
  atType() { return this.now.t === 'name' && (/^[A-Z]/.test(this.now.v) || SCALAR.includes(this.now.v) || this.now.v in ALIAS || this.now.v === 'option'); }
  type(inside = false): TypeText {
    const p = this.place();
    if (!this.atType()) this.fail('expected a type');
    const name = this.toks[this.i++].v;
    if (name !== 'option') return { ...p, name };
    if (inside) this.fail('an option holds a number or a bool', this.toks[this.i - 1]);
    this.need('<');
    const of = this.type(true);
    this.need('>');
    return { ...p, name, of };
  }
  list<T>(close: string, one: () => T): T[] {
    const out: T[] = [];
    if (this.eat(close)) return out;
    do out.push(one()); while (this.eat(','));
    this.need(close);
    return out;
  }
  inside<T>(one: () => T): T {
    if (++this.depth > NESTED) throw new SyntaxFault(`more than ${NESTED} expressions inside each other`, this.line.line, this.now.at + 1, 'limit');
    const x = one();
    this.depth--;
    return x;
  }
  expr(): Expr {
    const start = this.now, e = this.inside((): Expr => {
      const p = this.place(), c = this.or();
      if (!this.eat('?')) return c;
      const a = this.expr();
      this.need(':');
      return { ...p, k: 'choice', c, a, b: this.expr() };
    });
    if (!this.depth && deeper(e, LEVELS)) this.long(start);
    return e;
  }
  long(t: Token): never { throw new SyntaxFault(`this expression has more than ${LEVELS} levels, and each operator in a row is one; give a part of it a name`, this.line.line, t.at + 1, 'limit'); }
  chain(ops: string[], next: () => Expr, once = false): Expr {
    const p = this.place();
    let a = next(), count = 0;
    while (this.now.t !== 'end' && ops.includes(this.now.v)) {
      if (++count >= LEVELS) this.long(this.now);
      const op = this.toks[this.i++].v;
      a = { ...p, k: 'binary', op, a, b: next() };
      if (once) break;
    }
    return a;
  }
  param(): Param {
    const p = this.place(), type = this.atType() ? this.type() : undefined;
    return { ...p, type, name: this.name() };
  }
  /** The sign of an assignment. `div=` is a word and a mark without a space between them. */
  assign(): string | null {
    const { v, at } = this.now, next = this.toks[this.i + 1];
    if (v === 'div' && next?.v === '=' && next.at === at + 3) {
      this.i += 2;
      return 'div=';
    }
    return ['=', '+=', '-=', '*=', '/=', '%='].includes(v) ? this.toks[this.i++].v : null;
  }
  /** `x, int y ->` at the start of a lambda. */
  names(): Param[] | undefined {
    let i = this.i;
    while (['name', 'mark'].includes(this.toks[i].t) && /^[\w,<>]+$/.test(this.toks[i].v)) i++;
    if (this.toks[i].v !== '->') return undefined;
    const out: Param[] = [];
    do out.push(this.param()); while (this.eat(','));
    this.need('->');
    return out;
  }
  or(): Expr { return this.chain(['||'], () => this.and()); }
  and(): Expr { return this.chain(['&&'], () => this.eq()); }
  eq(): Expr { return this.chain(['==', '!='], () => this.rel(), true); }
  rel(): Expr { return this.chain(['<', '<=', '>', '>='], () => this.sum(), true); }
  sum(): Expr { return this.chain(['+', '-'], () => this.prod()); }
  prod(): Expr { return this.chain(['*', '/', 'div', '%'], () => this.pre()); }
  pre(): Expr {
    const p = this.place();
    if (this.eat('-')) return { ...p, k: 'neg', a: this.inside(() => this.pre()) };
    if (this.eat('!')) return { ...p, k: 'not', a: this.inside(() => this.pre()) };
    let f = this.prim(), count = 0;
    while (this.eat('(')) if (++count > NESTED) throw new SyntaxFault(`more than ${NESTED} calls in a row`, this.line.line, this.now.at + 1, 'limit');
    else f = { ...p, k: 'call', f, args: this.list(')', () => this.expr()) };
    return f;
  }
  prim(): Expr {
    const p = this.place(), { t, v } = this.now;
    if (t === 'end') this.fail('a value is missing');
    this.i++;
    if (t === 'number') return { ...p, k: 'number', text: v };
    if (v === 'true' || v === 'false') return { ...p, k: 'bool', value: v === 'true' };
    if (v === 'none') return { ...p, k: 'none' };
    if (v === 'some' || v === '(') {
      if (v === 'some') this.need('(');
      const a = this.expr();
      this.need(')');
      return v === '(' ? { ...p, k: 'paren', a } : { ...p, k: 'some', a };
    }
    if (v === 'to') {
      this.need('<');
      const type = this.type();
      this.need('>');
      this.need('(');
      const a = this.expr();
      this.need(')');
      return { ...p, k: 'to', type, a };
    }
    if (v === '${') {
      const params = this.names();
      this.pins.push(params ? -1 : 0);
      const body = this.expr();
      this.need('}');
      const pins = this.pins.pop()!;
      return { ...p, k: 'lambda', params, body, pins: params?.length ?? pins, copies: [], types: [], calls: new Set(), owner: '' };
    }
    if (t === 'mark' && v[0] === '$') {
      const n = Number(v[1]);
      const outside = this.pins.at(-1) === undefined, named = this.pins.at(-1) === -1;
      if (!outside && !named) this.pins.push(Math.max(this.pins.pop()!, n + 1));
      return { ...p, k: 'pin', n, bad: outside ? 'stands outside of ${ }' : named ? 'stands in a ${ } that names its values' : undefined };
    }
    if (v === 'print') return { ...p, k: 'name', name: v };
    this.i--;
    if (t !== 'name') this.fail(`\`${v}\` cannot start a value`);
    return { ...p, k: 'name', name: this.name() };
  }
}

function header(r: Reader): Fn {
  const p = r.place();
  r.need('fn');
  const tag = r.tag();
  const result = r.is('void') ? { ...r.place(), name: r.toks[r.i++].v } : r.atType() ? r.type() : undefined;
  const name = r.name();
  const types: string[] = [];
  if (r.eat('<')) types.push(...r.list('>', () => r.typeName()));
  r.need('(');
  const params = r.list(')', () => r.param());
  r.end();
  return { ...p, tag, name, result, types, params, body: [], broken: false, mentions: new Set() };
}

class Body {
  lines: Line[]; i = 0; faults: { e: SyntaxFault; at?: Stmt }[] = [];
  /** The depth at which an `if` could not be read, so that its `elif` and `else` get no error of their own. */
  loose = -1;
  constructor(lines: Line[]) { this.lines = lines; }
  block(depth: number, above: Line): Stmt[] {
    const out: Stmt[] = [], more = () => this.i < this.lines.length && this.lines[this.i].depth >= depth;
    const fault = (text: string, l: Line, code?: string) => { this.faults.push({ e: new SyntaxFault(text, l.line, l.depth * 2 + 1, code) }); };
    if (depth > NESTED) {
      fault(`more than ${NESTED} blocks inside each other`, above, 'limit');
      while (more()) this.i++;
      return out;
    }
    while (more()) {
      const line = this.lines[this.i], word = /^ *([a-z]*)/.exec(line.text)![1], arm = word === 'elif' || word === 'else';
      if (line.depth > depth) {
        fault('this line stands too deep', line);
        for (let l = line; l?.depth > depth; l = this.lines[this.i]) out.push(this.bad('', this.block(l.depth, above), l));
        continue;
      }
      if (!arm) this.loose = -1;
      else if (this.loose === depth) {
        const at = this.unread(), own = this.faults.find(f => !f.at && f.e.line === at.line);
        if (own) own.at = at;
        out.push(at);
        this.loose = depth;
        continue;
      }
      const start = this.i;
      try {
        out.push(this.stmt(depth));
      } catch (e) {
        if (!(e instanceof SyntaxFault)) throw e;
        this.i = start;
        const at = this.unread();
        this.faults.push({ e, at });
        out.push(at);
        if (word === 'if') this.loose = depth;
      }
    }
    if (!out.length) fault('a block needs at least one line', above);
    return out;
  }
  bad(text: string, body: Stmt[], line: Line): Stmt {
    const [, word, name] = /^(let|var)(?:@\w+)? [^=]*?([a-z_]\w*) *=(?!=)/.exec(text) ?? [];
    return { id: '', line: line.line, column: line.depth * 2 + 1, k: 'bad', text, body, ...name && !WORDS.has(name) ? { word: word as 'let' | 'var', name } : {} };
  }
  /** The next line as it stands, with the lines below it. */
  unread(): Stmt {
    const line = this.lines[this.i++], below = this.lines[this.i]?.depth > line.depth;
    return this.bad(line.text.trim(), below ? this.block(line.depth + 1, line) : [], line);
  }
  stmt(depth: number): Stmt {
    const line = this.lines[this.i++];
    const word = /^ *([a-z]*)/.exec(line.text)![1];
    if (word === 'note') {
      const [, tag, text] = /^ *note(?:@([0-9a-z]{4,}))?(?: (.*))?$/.exec(line.text) ?? [];
      return { id: '', line: line.line, column: depth * 2 + 1, tag, k: 'note', text: (text ?? '').trimEnd() };
    }
    const r = new Reader(line), p = r.place();
    const whole = <T,>(x: T): T => { r.end(); return x; };
    switch (word) {
      case 'let': case 'var': {
        r.i++;
        const tag = r.tag(), type = r.atType() ? r.type() : undefined, name = r.name();
        r.need('=');
        return whole({ ...p, tag, k: word, type, name, e: r.expr() });
      }
      case 'do': r.i++; return whole({ ...p, tag: r.tag(), k: 'do', e: r.expr() });
      case 'return': {
        r.i++;
        const tag = r.tag();
        return whole({ ...p, tag, k: 'return', e: r.now.t === 'end' ? undefined : r.expr() });
      }
      case 'break': case 'continue': r.i++; return whole({ ...p, tag: r.tag(), k: word });
      case 'while': {
        r.i++;
        const tag = r.tag(), e = whole(r.expr());
        return { ...p, tag, k: 'while', e, body: this.block(depth + 1, line) };
      }
      case 'for': {
        r.i++;
        const tag = r.tag(), name = r.name();
        r.need('in');
        const a = r.expr();
        r.need('..');
        const b = whole(r.expr());
        return { ...p, tag, k: 'for', name, a, b, body: this.block(depth + 1, line) };
      }
      case 'if': return this.choice(r, p, line, depth);
      case 'elif': case 'else': return r.fail(`\`${word}\` without an \`if\` above it`);
    }
    const name = r.name(), op = r.assign();
    if (!op) return r.fail('expected a line that starts with a word of atto, or an assignment');
    return whole({ ...p, k: 'set', name, op, e: r.expr() });
  }
  /** The first line of an `elif` or `else`, or null if it cannot be read. */
  arm(line: Line, elif: boolean): { tag?: string; e?: Expr } | null {
    try {
      const r = new Reader(line);
      r.i++;
      const tag = r.tag(), e = elif ? r.expr() : undefined;
      r.end();
      return { tag, e };
    } catch (e) {
      if (!(e instanceof SyntaxFault)) throw e;
      this.faults.push({ e });
      return null;
    }
  }
  choice(r: Reader, p: Place, line: Line, depth: number): Stmt {
    r.i++;
    const tag = r.tag(), e = r.expr();
    r.end();
    const arms: Arm[] = [{ e, body: this.block(depth + 1, line) }];
    for (; ;) {
      const next = this.lines[this.i];
      const word = next?.depth === depth ? /^ *(elif|else)\b/.exec(next.text)?.[1] : undefined;
      if (!word) return { ...p, tag, k: 'if', arms };
      const head = this.arm(next, word === 'elif');
      if (!head) {
        this.loose = depth;
        return { ...p, tag, k: 'if', arms };
      }
      this.i++;
      const body = this.block(depth + 1, next);
      if (!head.e) return { ...p, tag, k: 'if', arms, other: { tag: head.tag, body } };
      arms.push({ tag: head.tag, e: head.e, body });
    }
  }
}

/** The expressions that stand directly in `e`, in the order of the text. */
export function parts(e: Expr): Expr[] {
  switch (e.k) {
    case 'paren': case 'neg': case 'not': case 'some': case 'to': return [e.a];
    case 'binary': return [e.a, e.b];
    case 'choice': return [e.c, e.a, e.b];
    case 'call': return [e.f, ...e.args];
    case 'lambda': return [e.body];
    default: return [];
  }
}

/** Whether the tree of `e` has more than `most` levels. No recursion, because it is asked before that is known to be safe. */
function deeper(e: Expr, most: number): boolean {
  let level = [e];
  for (let n = 0; level.length; n++) {
    if (n === most) return true;
    level = level.flatMap(parts);
  }
  return false;
}

/** Calls `f` for every expression below `e`, parents first. */
export function walk(e: Expr, f: (e: Expr) => void): void {
  f(e);
  for (const x of parts(e)) walk(x, f);
}

export function walkBody(body: Stmt[], stmt: (s: Stmt) => void, expr: (e: Expr) => void): void {
  for (const s of body) {
    stmt(s);
    if (s.k === 'if') {
      for (const a of s.arms) {
        walk(a.e, expr);
        walkBody(a.body, stmt, expr);
      }
      if (s.other) walkBody(s.other.body, stmt, expr);
    } else if (s.k === 'for') {
      walk(s.a, expr);
      walk(s.b, expr);
      walkBody(s.body, stmt, expr);
    } else {
      if ('e' in s && s.e) walk(s.e, expr);
      if (s.k === 'while' || s.k === 'bad') walkBody(s.body, stmt, expr);
    }
  }
}

function number(fn: Fn): void {
  let n = 0;
  const id = (p: Place) => { p.id = `${fn.name}#${n++}`; };
  id(fn);
  fn.params.forEach(id);
  walkBody(fn.body, id, e => {
    id(e);
    if (e.k === 'lambda') e.params?.forEach(id);
  });
}

export function parse(text: string): Unit {
  const errors: Fault[] = [], fns: Fn[] = [];
  const fault = (e: unknown, node = '') => {
    if (!(e instanceof SyntaxFault)) throw e;
    errors.push({ code: e.code, text: e.message, node, line: e.line, column: e.column });
  };
  const all = text.split('\n');
  const name = /^unit ([a-z_][a-z0-9_]*(?:\/[a-z_][a-z0-9_]*)*)$/.exec(all[1] ?? '')?.[1];
  if (all[0] !== 'atto core 1') fault(new SyntaxFault('the first line must be `atto core 1`', 1, 1));
  else if (!name) fault(new SyntaxFault('the second line must be `unit` and a name', 2, 1));
  const groups: Line[][] = [], odd = new Map<Line, SyntaxFault>(), used = new Set<string>();
  /** Without the first two lines the functions are read all the same. */
  const start = errors.length ? all.findIndex(l => /^fn\b/.test(l)) : 2;
  if (start >= 0) all.slice(start).forEach((text, i) => {
    if (!text.trim()) return;
    const space = /^ */.exec(text)![0].length, line = { depth: space && Math.max(1, Math.floor(space / 2)), text, line: start + i + 1 };
    if (space % 2) odd.set(line, new SyntaxFault('depth is two spaces for each level', line.line, 1));
    if (!space) groups.push([line]);
    else if (groups.length) groups.at(-1)!.push(line);
    else fault(new SyntaxFault('this line belongs to no function', line.line, 1));
  });
  for (const lines of groups) {
    let fn: Fn;
    try {
      fn = header(new Reader(lines[0]));
    } catch (e) {
      fault(e);
      continue;
    }
    fns.push(fn);
    const body = new Body(lines), faults: { e: SyntaxFault; at?: Place }[] = body.faults;
    body.i = 1;
    fn.body = body.block(1, lines[0]);
    for (const l of lines) if (odd.has(l)) faults.push({ e: odd.get(l)! });
    const tags: [string | undefined, Place][] = [[fn.tag, fn]];
    walkBody(fn.body, s => {
      tags.push([s.tag, s]);
      if (s.k === 'if') [...s.arms, s.other].forEach(a => tags.push([a?.tag, s]));
    }, () => { });
    for (const [tag, p] of tags) {
      if (tag && used.has(tag)) faults.push({ e: new SyntaxFault(`the id @${tag} is used twice`, p.line, p.column), at: p });
      if (tag) used.add(tag);
    }
    number(fn);
    fn.broken = faults.length > 0;
    faults.sort((a, b) => a.e.line - b.e.line || a.e.column - b.e.column).forEach(f => fault(f.e, (f.at ?? fn).id));
  }
  return { name: name ?? '', fns, errors };
}
