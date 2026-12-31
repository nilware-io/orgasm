/**
 * Short words for the tests: a program without its header, the report of the checker, and the
 * source text that an error points at.
 */
import { parse } from '../src/syntax.ts';
import { check, type Checked } from '../src/check.ts';
import { run } from '../src/run.ts';
import { report, type Report } from '../src/report.ts';

export const HEAD = 'atto core 1\nunit demo\n\n';

export function checked(body: string, seed?: number): Checked {
  return check(parse(HEAD + body.replace(/^\n/, '')), { seed });
}

export function look(body: string, seed?: number): Report {
  return report(checked(body, seed));
}

export function output(body: string): string[] {
  const program = checked(body);
  if (program.errors.length) throw new Error(program.errors.map(e => `${e.code}: ${e.text}`).join('\n'));
  const result = run(program);
  return result.stopped ? [...result.lines, `stopped: ${result.stopped}`] : result.lines;
}

/** Errors as `code | source text from the place on | ...`, so that a test shows the place. */
export function errors(body: string): string[] {
  const lines = (HEAD + body.replace(/^\n/, '')).split('\n');
  return look(body).errors.map(e => `${e.code} | ${lines[e.line - 1].slice(e.column - 1)}`);
}

export function typeOf(body: string, fn: string, name: string): string[] {
  const f = look(body).functions.find(f => f.name === fn)!;
  return f.instances.map(i => i.places.find(p => p.name === name)?.type ?? '-');
}

export function needs(body: string, fn: string): string[] {
  return look(body).functions.find(f => f.name === fn)!.needs.map(n => n.text);
}
