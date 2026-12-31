/**
 * The atto core as a library: text in, facts out. It uses nothing of Node and nothing of a browser, so it runs in both, also in
 * a worker. Everything outside of this folder takes it from here.
 *
 *   const unit = parse(text)                          always gives a unit, with `errors` for what could not be read
 *   const checked = check(unit, { milliseconds: 200 })
 *   const facts = report(checked)                     always there: also with errors, and if the time was over (`stopped`)
 *   const marked = changes(last, facts)               every type that an edit changed
 *   const clean = format(unit)                        the one way to write the text; for a unit without errors
 *
 * `run` is the interpreter and `program` gives the C++. Both need a program without errors.
 * language.md 11.7 describes the report.
 */
export { parse, type Expr, type Fault, type Fn, type Stmt, type Unit } from './syntax.ts';
export { check, type Checked, type Open, type Options, type Typed } from './check.ts';
export { report, type Conversion, type ErrorReport, type FnReport, type Goal, type LambdaReport, type NeedReport, type Port, type Report, type Row, type Spot, type Tree, type Use, type Wire } from './report.ts';
export { format } from './print.ts';
export { changes, type Change } from './changes.ts';
export { run, Unfinished, type Outcome } from './run.ts';
export { program } from './cpp.ts';
