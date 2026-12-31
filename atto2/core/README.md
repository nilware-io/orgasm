# The first core of atto

A small, complete part of the language: numbers, `bool`, small options, functions, generic functions, generic lambdas and conversions. It has its own type checker. C++ is only what it prints.
`../docs/language.md` section 11 defines it, and section 13 has the results.

```
fn same(x)
  return x == 3

fn main()
  do print(same(3))             x is an int
  do print(same(2.0))           x is a float
  do print(same(some(3)))       x is an option<int>
```

Lambdas are generic too. `${ $0 + 1 }` numbers its values; `${ x, int n -> x == n }` names them, and then an inner lambda can use them: `${ x -> ${ y -> x + y } }`.

`/` divides fractions and `div` whole numbers: `7 / 2` is 3.5, `7 div 2` is 3. The wrong one is an error.

## Use

Node 24 runs the TypeScript directly. There are no dependencies.

```
node src/cli.ts check file.atto            types and errors; exit 1 if there are errors
node src/cli.ts check file.atto --json     the same for tools: every place, every use
node src/cli.ts show file.atto             what each function needs, and with which types it is used
node src/cli.ts run file.atto              interpreter
node src/cli.ts fmt file.atto --write      the one way to write it
node src/cli.ts changes old.atto new.atto  every type that is another one in the second file; also --json
node src/cli.ts build file.atto -o file.cpp [--checked]

g++ -std=c++20 -O2 -ffp-contract=off -I rt file.cpp       the flag is required with g++
clang++ -std=c++20 -O2 -I rt file.cpp
```

`--checked` adds a check to every expression: the C++ does not compile if C++ sees another type than atto. A program that divides by zero ends with status 3. `run` ends with status 4 if calls nest too deep for the interpreter; the C++ can go deeper.

## As a library

`src/index.ts` is the only file to import. Nothing behind it uses Node or the browser. It was tried in a page and in a worker of Chromium, with the same reports as in Node.

```ts
import { changes, check, format, parse, report } from './src/index.ts';

const unit = parse(text);                              // never throws; what cannot be read is in unit.errors
const facts = report(check(unit, { milliseconds: 200 }));   // for every text; facts.stopped if the time was over
const marked = changes(last, facts);                   // the types that the edit changed
const clean = unit.errors.length ? text : format(unit);
```

`../docs/language.md` 11.7 describes the report, and the types are at the top of `src/report.ts`.

## Files

| File | Holds |
|---|---|
| `src/syntax.ts`, `src/print.ts` | the tree, the parser, `fmt` |
| `src/number.ts` | exact numbers, and what fits in which type |
| `src/names.ts` | names, scopes, numbers computed before types |
| `src/solve.ts` | types: classes, questions, rounds |
| `src/check.ts` | groups of functions, needs, instances, errors |
| `src/run.ts` | the interpreter |
| `src/cpp.ts`, `rt/atto.h` | the generated C++ and its runtime |
| `src/report.ts` | the report: lines, expressions, wires, types, conversions, needs, the instance behind each call |
| `src/changes.ts` | which types an edit changed |
| `src/index.ts`, `src/cli.ts` | the library and the commands |
| `examples/` | `same`, the agreed example; `tour`; `errors`; `clock` with `div` and `%`; `root`, Newton for two types; `curves`, lambdas that make lambdas; `primes`; `mandelbrot`, a picture of digits; `synth`, two voices as plain numbers |

## Tests

`npm test` runs 141 tests in about 35 seconds: the worked examples with hand-written results, errors with their places, a short run of each property, the faults that attacks found (`tests/calls.test.ts`), division (`tests/division.test.ts`), the report and the list of changes (`tests/report.test.ts`), the programs in `tests/programs`, which try to break the generated C++, and those in `examples`, and
programs that never end, which must not go on in C++. The last two need `clang++` or `g++`, or `CLANG` and `GXX` in the environment, and are skipped without.

`tests/random.ts` and `tests/closures.ts` write the random programs. The second has functions given to functions and lambdas that call each other, as the attacks did.

The long runs:

```
node tests/properties.ts order|needs|search|damage|loosen|passes|rings|moves|typing <first seed> <count>
node tests/differential.ts --from 0 --count 250 --out <folder>      EMXX=em++ adds wasm
node tests/differential.ts --from 0 --count 250 --out <folder> --weak <form>
node tests/fractions.ts 60000 <folder>
```

`--weak` takes one protection out of the generated C++; the run must then fail. Forms: `order wrap narrow divide toint negate fraction numbers fuse`.

## Known limits

- **The list of needs is incomplete in two cases**: a function that calls itself with a whole written header, and a lambda that is never called. A wrong use is refused, but the list does not show why.
- When two types meet in one value, `they meet at` names one line. If several lines connect them, the first in the text is named. A number that nothing decides has no such line: the error stands at the number.
- If a parameter is a function and is called in a chain, the list of needs doubles with each level: every call could give another type. `show` writes the first 12. A use with real types does not double.
- A program whose calls need more than 256 types inside each other, rings of more than 100 calls, more than 10,000 different calls or more than 400,000 steps is refused, also if its types would end somewhere. If it breaks two limits, the order of the functions can
  decide which of the two errors it gets.
- A lone number in recursion with other types is an `int` or a `float`, whatever stands outside: write a type or `1.0`, `../docs/language.md` 5.
- `a == b` between a `<T>` and an open parameter that later becomes an `int` is not reported in the function, only at a use that does not fit.
- Everything is checked from nothing each time: 0.4 seconds for a made-up program of 1,000 functions, 2.9 for another where each calls the next, measured on one machine. Refusing a program without an end can take 26 seconds.
- The report has all types of all uses. For a made-up program of 1,000 functions with 2,001 uses it is 37 MB of JSON; a view in the same page can take the object instead.
- `changes` leaves out a function that cannot be read on one side, and takes a renamed function for a new one.
- An option can be compared and not opened. There are no strings, lists, records or libraries, and no view.
- At most 50 expressions or blocks inside each other, and 250 levels in the tree of an expression, where each operator in a row is one.
- Three attacks from outside, repaired since. Nobody else has looked at the third repairs.
