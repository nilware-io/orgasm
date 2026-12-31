#!/usr/bin/env node
/**
 * atto on the command line. Exit status: 0 fine, 1 errors in the program, 2 wrong use, 3 the program
 * stopped itself, 4 the interpreter gave up.
 *
 *   atto check file.atto [--json]          errors; or everything the view needs
 *   atto show  file.atto                   functions, what they need, and how they are used
 *   atto run   file.atto                   runs main in the interpreter
 *   atto build file.atto -o file.cpp [--checked]
 *   atto fmt   file.atto [--write]
 *   atto changes old.atto new.atto [--json]    every type that is another one in the second file
 *
 * `run` works in a thread of its own, because only a thread can have a larger stack. Calls that
 * nest deeper than that stack allows end with status 4; the generated C++ can go deeper.
 */
import { isMainThread, Worker } from 'node:worker_threads';
import { readFileSync, writeFileSync } from 'node:fs';
import { changes, check, format, parse, program, report, run, Unfinished } from './index.ts';

/** Megabytes of stack for `run`, and how many needs of a function `show` writes. */
const STACK = 512, SHOWN = 12;
const [command, file, ...rest] = process.argv.slice(2);
const has = (o: string) => rest.includes(o);

function fail(status: number, text: string): never {
  console.error(text);
  process.exit(status);
}

if (!file || !['check', 'show', 'run', 'build', 'fmt', 'changes'].includes(command)) fail(2, 'atto check|show|run|build|fmt file.atto');
if (command === 'run' && isMainThread) {
  const worker = new Worker(new URL(import.meta.url), { argv: process.argv.slice(2), resourceLimits: { stackSizeMb: STACK } });
  process.exitCode = await new Promise<number>(done => worker.on('exit', done));
} else work();

/** Writes all of a long text, also into a pipe, before the process ends. */
function end(text: string, status: number): void {
  process.exitCode = status;
  process.stdout.write(text);
}

function read(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return fail(2, `${file}: cannot be read`);
  }
}

function work(): void {
  const unit = parse(read(file));

  if (command === 'fmt') {
    if (unit.errors.length) fail(1, unit.errors.map(e => `${file}:${e.line}:${e.column}: ${e.code}: ${e.text}`).join('\n'));
    if (!has('--write')) return end(format(unit), 0);
    writeFileSync(file, format(unit));
    return;
  }

  const c = check(unit), r = report(c);
  if (command === 'changes') {
    if (!rest[0]) fail(2, 'atto changes old.atto new.atto');
    const all = changes(r, report(check(parse(read(rest[0])))));
    const line = (x: typeof all[number]) => `${rest[0]}:${x.line}:${x.column}: ${x.what === 'name' || x.what === 'param' ? x.name : x.what === 'value' ? 'a value' : `${x.what} of ${x.node === `${x.function}#0` ? x.function : `the lambda in ${x.function}`}`}: ${x.before} -> ${x.after}\n`;
    return end(has('--json') ? JSON.stringify(all) + '\n' : all.map(line).join(''), 0);
  }
  /** A lambda has no name, so its place is shown. */
  const placed = (text: string) => text.replace(/lambda (\w+#\d+)/g, (_, id) => `the lambda at ${c.places.get(id)!.line}:${c.places.get(id)!.column}`);
  const errors = r.errors.map(e => [`${file}:${e.line}:${e.column}: ${e.code}: ${placed(e.text)}`,
    ...e.trail.map(t => `  from ${file}:${t.line}:${t.column}`), ...e.causes.map(t => `  because of ${file}:${t.line}:${t.column}`),
    ...e.meets ? [`  they meet at ${file}:${e.meets.line}:${e.meets.column}`] : []].join('\n'));

  if (command === 'check') {
    if (has('--json')) return end(JSON.stringify(r) + '\n', errors.length ? 1 : 0);
    if (errors.length) console.error(errors.join('\n'));
    return end('', errors.length ? 1 : 0);
  }
  if (command === 'show') {
    for (const f of r.functions) {
      console.log(`fn ${f.name}(${f.params.map(p => `${p.name}: ${p.type}`).join(', ')}) -> ${f.result}${f.ok ? '' : '   has errors'}`);
      const more = f.needs.length - SHOWN;
      if (f.needs.length) console.log(`  needs ${f.needs.slice(0, SHOWN).map(n => n.text).join('; ')}${more > 0 ? `; and ${more} more` : ''}`);
      for (const i of f.instances) if (i.args.length) console.log(`  used as (${i.args.join(', ')}) -> ${i.result}`);
    }
    return;
  }
  if (errors.length) fail(1, errors.join('\n'));
  if (command === 'build') {
    const at = rest.indexOf('-o');
    if (at < 0 || !rest[at + 1]) fail(2, 'atto build file.atto -o file.cpp');
    writeFileSync(rest[at + 1], program(c, { checked: has('--checked') }));
  } else {
    if (!c.main) fail(1, `${file}: there is no main`);
    try {
      const result = run(c);
      end(result.lines.map(l => l + '\n').join(''), result.stopped ? 3 : 0);
      if (result.stopped) console.error(`stopped: ${result.stopped}`);
    } catch (e) {
      if (!(e instanceof Unfinished)) throw e;
      fail(4, `${file}: the interpreter gave up: calls nest too deep for it. The generated C++ can go deeper`);
    }
  }
}
