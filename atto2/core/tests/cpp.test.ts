/**
 * The generated C++: its text for the forms that protect against C++, and the programs of
 * tests/programs, which try to break them, and of examples/ in the interpreter and with every compiler found.
 * CLANG and GXX name the compilers, else clang++ and g++. Without a compiler that part is skipped.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { parse } from '../src/syntax.ts';
import { check } from '../src/check.ts';
import { program } from '../src/cpp.ts';
import { run } from '../src/run.ts';
import { checked, look, output } from './helpers.ts';

const CORE = fileURLToPath(new URL('..', import.meta.url)), RT = fileURLToPath(new URL('../rt', import.meta.url));
const body = (text: string) => program(checked(text));

test('operands with effects get a name first, left to right', () => {
  const cpp = body('fn say(x)\n  do print(x)\n  return x\n\nfn main()\n  do print(say(1) - say(2) * 3)\n');
  assert.match(cpp, /const std::int32_t t1 = [^\n]*say_i1\(1\);\n[^\n]*atto::sub\(t1, atto::mul\([^\n]*say_i1\(2\), 3\)\)/);
});

test('all arithmetic is a call', () => {
  const cpp = body('fn main()\n  let int a = 0\n  let u8 b = 200\n  do print(0.0 - to<float>(a))\n  do print(b + b)\n');
  assert.match(cpp, /atto::sub\(0\.0f, static_cast<float>\(a_v\)\)/);
  assert.match(cpp, /atto::add\(b_v, b_v\)/);
});

test('a negated zero that is computed keeps its sign, a written one has none', () => {
  assert.deepEqual(output('fn main()\n  let int a = 0\n  do print(0.0 - to<float>(a))\n  do print(-to<float>(a))\n  do print(-0.0)\n'), ['0', '-0', '0']);
});

test('needs do not double with each level of calls', () => {
  const levels = Array.from({ length: 80 }, (_, i) => `fn g${i + 1}(x)\n  return g${i}(x) + g${i}(x + 1)\n`).join('\n');
  const r = look(`fn g0(x)\n  return x * 3 + 1\n\n${levels}\nfn main()\n  do print(g80(1) == 1)\n  do print(g80(1.5) == 1)\n`);
  assert.deepEqual(r.errors, []);
  assert.equal(Math.max(...r.functions.map(f => f.needs.length)) <= 3, true);
});

test('a step that can stop the program is an effect; one that cannot is none', () => {
  const zero = body('fn say()\n  do print(1)\n  return 2\n\nfn main()\n  let int x = 4\n  do print(x div 0 + say())\n  do print(x div 2 + say())\n');
  assert.match(zero, /const std::int32_t t1 = atto::div\(x_v, 0, /);
  assert.match(zero, /atto::add\(atto::div\(x_v, 2, /);
});

const tools = [process.env.CLANG ?? 'clang++', process.env.GXX ?? 'g++'].filter(t => spawnSync(t, ['--version']).status === 0);
const PROGRAMS = ['tests/programs', 'examples'].flatMap(d => readdirSync(join(CORE, d)).sort().map(f => `${d}/${f}`)).filter(f => f !== 'examples/errors.atto');
for (const file of PROGRAMS) test(file, { skip: !tools.length && 'no C++ compiler' }, () => {
  const c = check(parse(readFileSync(join(CORE, file), 'utf8')));
  assert.deepEqual(c.errors, []);
  const r = run(c), dir = mkdtempSync(join(tmpdir(), 'atto-core-'));
  try {
    for (const strict of [false, true]) {
      writeFileSync(join(dir, 'a.cpp'), program(c, { checked: strict }));
      for (const tool of tools) {
        const made = spawnSync(tool, ['-std=c++20', '-O1', '-ffp-contract=off', '-w', '-I', RT, join(dir, 'a.cpp'), '-o', join(dir, 'a')], { encoding: 'utf8' });
        assert.equal(made.status, 0, made.stderr);
        const ran = spawnSync(join(dir, 'a'), [], { encoding: 'utf8' });
        assert.equal(ran.stdout, r.lines.map(l => l + '\n').join(''));
        assert.equal(ran.stderr, r.stopped ? `stopped: ${r.stopped}\n` : '');
        assert.equal(ran.status, r.stopped ? 3 : 0);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** `u_int`, `u_char` and others are types of system headers, so `u_` in front was not enough. */
test('units may have the name of any word of C++', { skip: !tools.length && 'no C++ compiler' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'atto-core-'));
  try {
    for (const name of ['int', 'char', 'long/short', 'short', 'std', 'atto', 'main']) {
      const c = check(parse(`atto core 1\nunit ${name}\n\nfn main()\n  let f = \${ $0 + 1 }\n  do print(f(1))\n`));
      writeFileSync(join(dir, 'a.cpp'), `#include <sys/types.h>\n${program(c)}`);
      for (const tool of tools) {
        const made = spawnSync(tool, ['-std=c++20', '-ffp-contract=off', '-w', '-I', RT, join(dir, 'a.cpp'), '-o', join(dir, 'a')], { encoding: 'utf8' });
        assert.equal(made.status, 0, `${name}: ${made.stderr}`);
        assert.equal(spawnSync(join(dir, 'a'), [], { encoding: 'utf8' }).stdout, '2\n');
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const ENDLESS = {
  while: 'fn main()\n  var x = 1\n  while x != 0\n    x = x + 2\n  do print(7)\n',
  'while true': 'fn main()\n  var x = 1\n  while true\n    x = x + 2\n',
  result: 'fn int three(int s)\n  var x = s\n  while x != 1\n    x = x * 3\n  return x\n\nfn main()\n  do print(three(2))\n',
  function: 'fn int g(int x)\n  return g(x)\n\nfn main()\n  let int a = g(1)\n  do print(7)\n',
  lambda: 'fn main()\n  let w = ${ $1 == 0 ? 1 : $0($0, $1) }\n  let a = w(w, 5)\n  do print(7)\n',
};
for (const [name, text] of Object.entries(ENDLESS)) test(`a program that never ends does not go on: ${name}`, { skip: !tools.length && 'no C++ compiler' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'atto-core-'));
  try {
    writeFileSync(join(dir, 'a.cpp'), body(text));
    for (const tool of tools) {
      const made = spawnSync(tool, ['-std=c++20', '-O2', '-ffp-contract=off', '-w', '-I', RT, join(dir, 'a.cpp'), '-o', join(dir, 'a')], { encoding: 'utf8' });
      assert.equal(made.status, 0, made.stderr);
      const ran = spawnSync(join(dir, 'a'), [], { encoding: 'utf8', timeout: 300 });
      assert.equal(ran.stdout, '', tool);
      assert.equal(ran.status, null, `${tool}: the program ended`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
