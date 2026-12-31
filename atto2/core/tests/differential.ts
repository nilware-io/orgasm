/**
 * The same programs in the interpreter and as C++.
 *
 *   node tests/differential.ts --from 0 --count 1000 --out <folder> [--weak <form>]
 *
 * Programs of `typed` and `passed`, and accepted ones of `wild` and `nested`, are checked, read by the verifier, run by the
 * interpreter, and printed as C++ into one file: one namespace for each program and one `main` that
 * runs them all. Two files are made. `plain.cpp` is what atto normally generates. In `checked.cpp`
 * every expression also asserts that C++ gives it the type that atto found; it is compiled with all
 * warnings about conversions as errors.
 *
 * Compilers come from the environment, and the ones that are missing are left out:
 * CLANG (or clang++), GXX (or g++), EMXX with node.
 *
 * `--weak` takes one protection out of the generated C++, to see that this test notices. With it,
 * the interpreter's result is expected to differ, or the build to fail.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { parse } from '../src/syntax.ts';
import { check } from '../src/check.ts';
import { run, Unfinished } from '../src/run.ts';
import { call, Forms, functions, scalar } from '../src/cpp.ts';
import { isFraction, isWhole, type Exact } from '../src/number.ts';
import { typed, wild } from './random.ts';
import { nested, passed } from './closures.ts';
import { verify } from './verify.ts';

const WARN = ['-Werror', '-Wall', '-Wextra', '-Wconversion', '-Wsign-conversion', '-Wfloat-conversion', '-Wdouble-promotion', '-Wold-style-cast', '-Wshadow',
  '-Wno-tautological-compare', '-Wno-parentheses-equality', '-Wno-bool-compare', '-Wno-type-limits', '-Wno-infinite-recursion', '-Wno-div-by-zero'];
const CLANG_WARN = [...WARN, '-Wimplicit-int-conversion', '-Wshorten-64-to-32', '-Wimplicit-float-conversion', '-Wimplicit-int-float-conversion', '-Wbitfield-conversion',
  '-Wno-tautological-constant-out-of-range-compare', '-Wno-tautological-overlap-compare', '-Wno-bool-operation', '-Wno-unknown-warning-option', '-Wno-constant-logical-operand'];
const GCC_WARN = [...WARN, '-Warith-conversion', '-Wno-duplicated-branches', '-Wno-int-in-bool-context', '-Wno-logical-op'];

/** Each weak form goes back to what one would write by hand. */
export const WEAK: Record<string, () => Forms> = {
  order: () => Object.assign(new Forms(), { name: () => false }),
  wrap: () => Object.assign(new Forms(), {
    whole: (op: string, a: string, b: string, place: string, t: string) => op === 'div' || op === '%' ? new Forms().whole(op, a, b, place, t) : `(${a} ${op} ${b})`,
  }),
  narrow: () => Object.assign(new Forms(), {
    whole: (op: string, a: string, b: string, place: string, t: string) =>
      op === 'div' || op === '%' ? new Forms().whole(op, a, b, place, t) : t.endsWith('8') || t.endsWith('16') ? `(${a} ${op} ${b})` : new Forms().whole(op, a, b, place, t),
  }),
  divide: () => Object.assign(new Forms(), {
    whole: (op: string, a: string, b: string, place: string, t: string) => op === 'div' || op === '%' ? `static_cast<${scalar(t)}>(${a} ${op === '%' ? op : '/'} ${b})` : new Forms().whole(op, a, b, place, t),
  }),
  toint: () => Object.assign(new Forms(), { convert: (a: string, _from: string, to: string) => `static_cast<${scalar(to)}>(${a})` }),
  negate: () => Object.assign(new Forms(), { negate: (a: string, t: string) => isWhole(t) ? `(-${a})` : new Forms().negate(a, t) }),
  numbers: () => Object.assign(new Forms(), {
    number: (x: Exact, t: string) => isFraction(t) ? new Forms().number(x, t).replace('f', '') : isWhole(t) ? `(${x.n})` : '',
  }),
  fraction: () => Object.assign(new Forms(), {
    fraction: (op: string, a: string, b: string) => `(${a} ${op} ${b})`,
    negate: (a: string, t: string) => isFraction(t) ? `(-${a})` : new Forms().negate(a, t),
  }),
  fuse: () => new Forms(),
};

export interface Batch { programs: number; accepted: number; left: number; lines: number; stopped: number; instances: number; wrongTypes: string[]; expected: string; plain: string; checked: string }

export function batch(from: number, count: number, weak?: string): Batch {
  const b: Batch = { programs: 0, accepted: 0, left: 0, lines: 0, stopped: 0, instances: 0, wrongTypes: [], expected: '', plain: '', checked: '' };
  const plain: string[] = [], checked: string[] = [], calls: string[] = [], expected: string[] = [];
  const forms = weak ? WEAK[weak]() : undefined;
  for (let seed = from; seed < from + count; seed++) for (const kind of ['t', 'w', 'p', 'n']) {
    const source = kind === 't' ? typed(seed) : kind === 'p' ? passed(seed) : { text: kind === 'w' ? wild(seed) : nested(seed), types: new Map<string, string>() };
    const name = `${kind}${seed}`, c = check(parse(source.text.replace('unit demo', `unit ${name}`)));
    b.programs++;
    if (c.errors.length || !c.main) {
      if (kind === 't' || kind === 'p') b.wrongTypes.push(`${name}: a correct program was refused: ${c.errors[0].text}`);
      continue;
    }
    b.wrongTypes.push(...verify(c).map(w => `${name}: ${w}`));
    for (const [id, p] of c.places) {
      const label = (p as { name?: string }).name, want = label ? source.types.get(label) : undefined, got = c.main.types.get(id)?.key;
      if (want && got && id.startsWith('main#') && 'k' in p && ['let', 'var', 'for'].includes(String(p.k)) && got !== want) b.wrongTypes.push(`${name}: ${label} is ${got}, meant ${want}`);
    }
    try {
      const r = run(c, { steps: 50_000, depth: 400 });
      if (r.lines.length > 2000) throw new Unfinished('lines');
      expected.push(`# ${name}`, ...r.lines, ...r.stopped ? [`stopped: ${r.stopped}`] : []);
      if (r.stopped) b.stopped++;
    } catch (e) {
      if (!(e instanceof Unfinished)) throw e;
      b.left++;
      continue;
    }
    b.accepted++;
    b.instances += c.instances.length;
    plain.push(functions(c, { forms }));
    checked.push(functions(c, { forms, checked: true }));
    calls.push(`    one("${name}", [] { ${call(c)} });`);
  }
  b.lines = expected.length;
  const head = '#define ATTO_TRAP_THROWS\n#include "atto.h"\n\n', tail = `
template <class F> static void one(const char* name, F run) {
    std::printf("# %s\\n", name);
    try {
        run();
    } catch (const atto::stopped& s) {
        std::printf("stopped: division by zero at %s\\n", s.place);
    }
}

int main() {
${calls.join('\n')}
    return 0;
}
`;
  b.expected = expected.join('\n') + '\n';
  b.plain = head + plain.join('\n') + tail;
  b.checked = head + checked.join('\n') + tail;
  return b;
}

const RT = fileURLToPath(new URL('../rt', import.meta.url));

interface Build { name: string; tool: string; file: 'plain' | 'checked'; flags: string[]; wasm?: boolean }

function builds(weak?: string): Build[] {
  const works = (tool: string) => spawnSync(tool, ['--version']).status === 0;
  const clang = process.env.CLANG ?? 'clang++', gxx = process.env.GXX ?? 'g++', em = process.env.EMXX;
  const out: Build[] = [], fuse = weak === 'fuse' ? 'fast' : 'off', soft = !!weak;
  if (works(clang)) out.push(
    { name: 'clang-O0-checked', tool: clang, file: 'checked', flags: ['-O0', ...soft ? ['-w'] : CLANG_WARN] },
    { name: 'clang-O2-native', tool: clang, file: 'plain', flags: ['-O2', '-march=native', `-ffp-contract=${fuse}`, '-w'] },
    { name: 'clang-sanitize', tool: clang, file: 'plain', flags: ['-O1', '-w', '-fsanitize=undefined,float-cast-overflow', '-fno-sanitize-recover=all'] });
  if (works(gxx)) out.push(
    { name: 'gcc-O0-checked', tool: gxx, file: 'checked', flags: ['-O0', ...soft ? ['-w'] : GCC_WARN] },
    { name: 'gcc-O2-native', tool: gxx, file: 'plain', flags: ['-O2', '-march=native', `-ffp-contract=${fuse}`, '-w'] });
  if (em && !weak) out.push({ name: 'wasm-O2', tool: em, file: 'plain', flags: ['-O2', '-w', '-fwasm-exceptions', '-sALLOW_MEMORY_GROWTH=1', '-sSTACK_SIZE=1048576'], wasm: true });
  return out;
}

export function compare(b: Batch, dir: string, weak?: string): { name: string; result: string }[] {
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(RT, 'atto.h'), join(dir, 'atto.h'));
  if (weak === 'fuse') writeFileSync(join(dir, 'atto.h'), readFileSync(join(RT, 'atto.h'), 'utf8').replace('#pragma STDC FP_CONTRACT OFF', ''));
  for (const f of ['plain', 'checked'] as const) writeFileSync(join(dir, `${f}.cpp`), b[f]);
  writeFileSync(join(dir, 'expected.txt'), b.expected);
  return builds(weak).map(({ name, tool, file, flags, wasm }) => {
    const exe = join(dir, name + (wasm ? '.js' : ''));
    const made = spawnSync(tool, ['-std=c++20', ...flags, '-I', dir, join(dir, `${file}.cpp`), '-o', exe], { encoding: 'utf8', maxBuffer: 1 << 28 });
    if (made.status !== 0) {
      writeFileSync(join(dir, `${name}.log`), made.stderr);
      return { name, result: `does not compile: ${/(error|fatal)[^\n]*/.exec(made.stderr)?.[0] ?? made.stderr.slice(0, 200)}` };
    }
    const ran = wasm ? spawnSync(process.execPath, [exe], { encoding: 'utf8', maxBuffer: 1 << 28 }) : spawnSync(exe, [], { encoding: 'utf8', maxBuffer: 1 << 28 });
    writeFileSync(join(dir, `${name}.txt`), ran.stdout);
    if (ran.status !== 0) return { name, result: `ended with ${ran.status ?? ran.signal}: ${(ran.stderr ?? '').slice(0, 300)}` };
    if (ran.stdout === b.expected) return { name, result: 'same' };
    const x = ran.stdout.split('\n'), y = b.expected.split('\n'), i = x.findIndex((l, n) => l !== y[n]);
    const program = y.slice(0, i + 1).reverse().find(l => l.startsWith('# '));
    return { name, result: `differs in ${x.filter((l, n) => l !== y[n]).length} lines, first in ${program}: ${x[i]} for ${y[i]}` };
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name: string) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
  const from = Number(arg('--from') ?? 0), count = Number(arg('--count') ?? 200), weak = arg('--weak');
  const b = batch(from, count, weak), { expected: _e, plain: _p, checked: _c, wrongTypes, ...numbers } = b;
  console.log(JSON.stringify({ from, weak, ...numbers, wrongTypes: wrongTypes.length }));
  wrongTypes.slice(0, 5).forEach(w => console.log('TYPES', w));
  const results = compare(b, arg('--out') ?? 'out', weak);
  results.forEach(r => console.log(`${from} ${r.name}: ${r.result}`));
  if (!weak && (wrongTypes.length || results.some(r => r.result !== 'same'))) process.exitCode = 1;
}
