/**
 * What can be said about a program without types: which name stands for what, the value of
 * everything that has only numbers in it, and whether a function returns on every path.
 *
 * The results are written into the tree: `local`, `fn` and `exact` on expressions, and for each
 * lambda what it copies, which type names it uses and which functions it mentions. A name that
 * means nothing gets `bad`, so that the checker does not report it a second time.
 *
 * language.md 11.2 and 11.3.
 */
import { ARITH, compute, readNumber, type Exact } from './number.ts';
import { exprText } from './print.ts';
import { ALIAS, SCALAR, type Expr, type Fault, type Fn, type Lambda, type Local, type Param, type Place, type Stmt, type TypeText, type Unit } from './syntax.ts';

const WHY = { large: ['limit', 'has more than 4096 bits'], zero: ['not-possible', 'divides by zero'], whole: ['not-possible', 'needs whole numbers'] };

class Names {
  fn: Fn; fns: Set<string>; faults: Fault[] = []; scopes: Map<string, Local>[] = [new Map()]; lambdas: { e: Lambda; depth: number }[] = []; loops = 0;
  constructor(fn: Fn, fns: Set<string>) {
    this.fn = fn;
    this.fns = fns;
  }
  fault(code: string, text: string, p: Place) { this.faults.push({ code, text, node: p.id, line: p.line, column: p.column }); }
  find(name: string): [Local, number] | null {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const l = this.scopes[i].get(name);
      if (l) return [l, i];
    }
    return null;
  }
  declare(kind: Local['kind'], name: string, p: Place, value?: Exact): Local {
    if (this.fns.has(name)) this.fault('name', `${name} is already a function`, p);
    else if (this.find(name)) this.fault('name', `${name} is already declared here`, p);
    const local: Local = { kind, name, key: p.id, value };
    this.scopes.at(-1)!.set(name, local);
    return local;
  }
  params(all: Param[]): void {
    for (const p of all) {
      if (p.type) this.type(p.type);
      p.local = this.declare('param', p.name, p);
    }
  }
  type(t: TypeText): void {
    if (t.of) return this.type(t.of);
    if (SCALAR.includes(t.name) || t.name in ALIAS || t.name === 'void') return;
    if (!this.fn.types.includes(t.name)) return this.fault('name', `there is no type ${t.name}`, t);
    for (const l of this.lambdas) if (!l.e.types.includes(t.name)) l.e.types.push(t.name);
  }
  name(e: Expr & { k: 'name' }): void {
    if (e.name === 'print') {
      e.fn = 'print';
      return;
    }
    const found = this.find(e.name);
    if (!found) {
      if (!this.fns.has(e.name)) {
        e.bad = true;
        return this.fault('name', `there is no ${e.name}`, e);
      }
      e.fn = e.name;
      this.fn.mentions.add(e.name);
      for (const l of this.lambdas) l.e.calls.add(e.name);
      return;
    }
    const [local, depth] = found;
    e.local = local;
    if (local.kind === 'number') {
      e.exact = local.value;
      return;
    }
    for (const l of this.lambdas) {
      if (depth >= l.depth) continue;
      if (local.kind === 'var') {
        e.bad = true;
        return this.fault('not-possible', `a lambda cannot use the var ${e.name}`, e);
      }
      if (!l.e.copies.includes(local)) l.e.copies.push(local);
    }
  }
  fold(e: Expr, x: ReturnType<typeof compute>): void {
    if (typeof x !== 'string') e.exact = x;
    else this.fault(WHY[x][0], `${exprText(e)} ${WHY[x][1]}${x === 'whole' && e.k === 'binary' && e.op === 'div' ? '; / divides fractions' : ''}`, e);
  }
  expr(e: Expr): void {
    switch (e.k) {
      case 'number': return this.fold(e, readNumber(e.text));
      case 'name': return this.name(e);
      case 'pin': if (e.bad) this.fault('name', `$${e.n} ${e.bad}`, e); return;
      case 'paren': case 'neg': case 'not': case 'some':
        this.expr(e.a);
        if (e.a.exact && e.k === 'paren') e.exact = e.a.exact;
        if (e.a.exact && e.k === 'neg') e.exact = { ...e.a.exact, n: -e.a.exact.n };
        return;
      case 'binary':
        this.expr(e.a);
        this.expr(e.b);
        if (e.a.exact && e.b.exact && ARITH.includes(e.op)) this.fold(e, compute(e.op, e.a.exact, e.b.exact));
        return;
      case 'choice': [e.c, e.a, e.b].forEach(x => this.expr(x)); return;
      case 'call': [e.f, ...e.args].forEach(x => this.expr(x)); return;
      case 'to':
        this.type(e.type);
        if (e.type.of) this.fault('not-possible', 'nothing converts to an option; write some( )', e);
        return this.expr(e.a);
      case 'lambda':
        e.owner = this.fn.name;
        this.lambdas.push({ e, depth: this.scopes.length });
        this.scopes.push(new Map());
        this.params(e.params ?? []);
        this.expr(e.body);
        this.scopes.pop();
        this.lambdas.pop();
        return;
    }
  }
  block(body: Stmt[]): void {
    this.scopes.push(new Map());
    body.forEach(s => this.stmt(s));
    this.scopes.pop();
  }
  loop(body: Stmt[], inner: () => void = () => { }): void {
    this.scopes.push(new Map());
    this.loops++;
    inner();
    this.block(body);
    this.loops--;
    this.scopes.pop();
  }
  stmt(s: Stmt): void {
    switch (s.k) {
      case 'let': case 'var': {
        if (s.type) this.type(s.type);
        this.expr(s.e);
        const plain = s.k === 'let' && !s.type && s.e.exact;
        s.local = this.declare(plain ? 'number' : s.k, s.name, s, plain || undefined);
        return;
      }
      case 'set': {
        this.expr(s.e);
        const local = this.find(s.name)?.[0];
        if (!local) this.fault('name', `there is no ${s.name}`, s);
        else if (local.kind !== 'var') this.fault('not-possible', `${s.name} is not a var and cannot be assigned`, s);
        else s.local = local;
        return;
      }
      case 'do': return this.expr(s.e);
      case 'return': if (s.e) this.expr(s.e); return;
      case 'break': case 'continue': if (!this.loops) this.fault('not-possible', `${s.k} stands outside of a loop`, s); return;
      case 'if':
        for (const a of s.arms) {
          this.expr(a.e);
          this.block(a.body);
        }
        if (s.other) this.block(s.other.body);
        return;
      case 'while': this.expr(s.e); return this.loop(s.body);
      case 'for':
        this.expr(s.a);
        this.expr(s.b);
        return this.loop(s.body, () => { s.local = this.declare('for', s.name, s); });
      case 'bad':
        this.block(s.body);
        if (s.name) s.local = this.declare(s.word!, s.name, s);
        return;
    }
  }
  run(): Fault[] {
    const { fn } = this;
    if (fn.name === 'main' && (fn.params.length || fn.types.length)) this.fault('not-possible', 'main takes nothing', fn);
    if (new Set(fn.types).size < fn.types.length) this.fault('name', 'a type name is declared twice', fn);
    if (fn.result) this.type(fn.result);
    this.params(fn.params);
    this.block(fn.body);
    const none = fn.result ? fn.result.name === 'void' : !returnsValue(fn);
    if (!none && !fn.broken && !leaves(fn.body)) this.fault('no-return', `${fn.name} does not return a value on every path`, fn);
    return this.faults;
  }
}

function some(body: Stmt[], f: (s: Stmt) => boolean, loops: boolean): boolean {
  return body.some(s => f(s)
    || s.k === 'if' && (s.arms.some(a => some(a.body, f, loops)) || !!s.other && some(s.other.body, f, loops))
    || loops && (s.k === 'while' || s.k === 'for') && some(s.body, f, loops));
}

export const returnsValue = (fn: Fn): boolean => some(fn.body, s => s.k === 'return' && !!s.e, true);

export const forever = (s: Stmt): boolean =>
  s.k === 'while' && s.e.k === 'bool' && s.e.value && !some(s.body, x => x.k === 'break', false);

/** Whether control never goes on behind the last line. */
export function leaves(body: Stmt[]): boolean {
  return body.some(s => s.k === 'return' || s.k === 'break' || s.k === 'continue' || forever(s)
    || s.k === 'if' && !!s.other && s.arms.every(a => leaves(a.body)) && leaves(s.other.body));
}

export function resolve(unit: Unit): Fault[] {
  const count = new Map<string, number>();
  for (const f of unit.fns) count.set(f.name, (count.get(f.name) ?? 0) + 1);
  const faults: Fault[] = [], all = new Set(count.keys());
  for (const f of unit.fns) {
    f.mentions = new Set();
    if (count.get(f.name)! > 1) faults.push({ code: 'name', text: `there are ${count.get(f.name)} functions ${f.name}`, node: f.id, line: f.line, column: f.column });
    const found = new Names(f, all).run();
    // What a line says that could not be read is not known, so nothing is said about the names around it.
    if (f.broken) f.mentions = new Set();
    else faults.push(...found);
  }
  return faults;
}
