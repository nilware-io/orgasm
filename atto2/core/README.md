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

## Use

Node 24 runs the TypeScript directly. There are no dependencies. The checker, the interpreter and the generator do not use Node's own libraries, so they are meant to run in a browser too; that was not tried.

```
node src/cli.ts check file.atto            types and errors; exit 1 if there are errors
node src/cli.ts check file.atto --json     the same for tools: every place, every use
node src/cli.ts show file.atto             what each function needs, and with which types it is used
node src/cli.ts run file.atto              interpreter
node src/cli.ts fmt file.atto --write      the one way to write it
node src/cli.ts build file.atto -o file.cpp [--checked]

g++ -std=c++20 -O2 -ffp-contract=off -I rt file.cpp       the flag is required with g++
clang++ -std=c++20 -O2 -I rt file.cpp
```

`--checked` adds a check to every expression: the C++ does not compile if C++ sees another type than atto. A program that divides by zero ends with status 3. `run` ends with status 4 if calls nest too deep for the interpreter; the C++ can go deeper.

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
| `src/report.ts`, `src/cli.ts` | JSON (lines, wires, types, the instance behind each call) and the commands |
| `examples/` | the agreed example, a tour, and errors |

## Tests

`npm test` runs 67 tests: the worked examples with hand-written results, errors with their places, a short run of each property, the programs in `tests/programs`, which try to break the generated C++, and
programs that never end, which must not go on in C++. The last two need `clang++` or `g++`, or `CLANG` and `GXX` in the environment, and are skipped without.

The long runs:

```
node tests/properties.ts order|needs|search|damage|loosen|passes <first seed> <count>
node tests/differential.ts --from 0 --count 250 --out <folder>      EMXX=em++ adds wasm
node tests/differential.ts --from 0 --count 250 --out <folder> --weak <form>
node tests/fractions.ts 60000 <folder>
```

`--weak` takes one protection out of the generated C++; the run must then fail. Forms: `order wrap narrow divide toint negate fraction numbers fuse`.

## Known limits

- **The list of needs is incomplete in two cases**: a function that calls itself with a whole written header, and a lambda that is never called. A wrong use is refused, but the list does not show why.
- When two parameters must have the same type, the error names the places that brought the types, not the line that connects them.
- If a parameter is a function and is called in a chain, the list of needs doubles with each level: every call could give another type. `show` writes the first 12. A use with real types does not double.
- A lambda that calls itself at several places with values of different types can reach the step limit. That is an error, never a wrong result.
- Everything is checked from nothing each time: 0.2 seconds for a made-up program of 1,000 functions, 1.8 seconds for 5,000, measured on one machine.
- An option can be compared and not opened. There are no strings, lists, records or libraries, and no view.
- **The property `passes` still fails on rare lambdas that call themselves** (seeds 1600415, 1600647, 1601710, 1605439): the caller reads an inner number as another type than the instance has. The instance is what runs and
  what is shown; `docs/language.md` 13.2.
- At most 50 expressions or blocks inside each other and 1,000 operators in a row.
- One attack from outside, repaired since. Nobody else has looked at the repairs.
