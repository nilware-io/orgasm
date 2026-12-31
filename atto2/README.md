# atto 2 (research)

A study of what attolang becomes: **a graph language of its own, with its own type checker, that can be reached from C++ by a one-way import and
that is compiled through generated C++** for desktop and web. The language is defined and its first small core is built. Nothing here is used by the rest of the repository.

| Folder | Holds |
|---|---|
| `docs/language.md` | **the language**: rules, generic functions, conversions, libraries, the graph, the first core, and what building it showed |
| `core/` | **built: the first core** in TypeScript: parser, checker, interpreter, C++ generator, tests |
| `docs/design.md` | the plan: decisions, what was measured, the view, targets, steps with sizes, risks, what the owner decided |
| `docs/kernel.md` | the line form of C++ that the importer reads through. **Not the language** |
| `mapper/` | built: `atto-kernel`, C++ to line form (`.kernel` files) and back, token for token. It becomes the front half of the importer |
| `resolve/` | built and retired: the solver that asked Clang for missing types. `RESULTS.md` and `STRICT.md` say why, `DESIGN.md` and `STRICT_RULE.md` what was tested. The last also counts which conversions C++ makes silently |

```
fn same(x)                    x : any type, needs  x == 3
  return x == 3

let a = same(5)               x is an int
let b = same(2.0)             x is a float, side by side
let c = to<float>(count)      a conversion is always written, with its target
let d = 7 / 2                 3.5: / is for fractions
let e = 7 div 2               3: div is for whole numbers and cuts off
let add = ${ x -> ${ y -> x + y } }      lambdas are generic too: add(1)(2), add(1.5)(2)
```

## What is decided

- After the import atto has nothing to do with C++. The atto file is the source, and nobody carries edits of the C++ back.
- An open type means "any type that fits". What fits is found in the body of the function. A person writes a type only to restrict.
- Conversions stand in the file, also those that C++ makes silently.
- A type name `<T>` that a person wrote stays any type. If the body would fix it, that is an error.
- Division has two signs, `/` for fractions and `div` for whole numbers. So a number keeps its division wherever it is moved.
- A later line may decide the type of a number. The view shows every type that an edit changed.
- A step from a small to a larger whole number is written, `to<u32>(b)`. The editor will add it.
- Outside libraries stay outside, behind interfaces.
- Programs for new work come first, the import of C++ later.
- A small core comes first, and is built: numbers, small options, functions, generic lambdas, conversions. Then the view in halugraph, then one feature at a time.

## State

- **The mapper works.** All 2,620 files that Clang accepts, from 19 code bases, keep every token on the way to the line form and back; 2,619 also give the same lines again.
  0.96% of the tokens stay closed. It keeps C++ and does not understand it: types, copies and destruction are still missing for an import into the language.
- **The solver for C++ failed** and is not continued: 38.5 of 1,000 filled-in types changed the program (the limit was 1).
- **The first core works.** 11,594 random programs gave the same results in its interpreter and in six C++ builds with Clang, g++ and wasm, and 3,419 new ones after division got two signs. 132,000 shuffles of functions and steps found no program whose types depend on the order.
  Building it corrected nine points of the language, and found a fault in g++ 15 that the generated code now avoids. `docs/language.md` 13 has the numbers and what they do not show.
- **It was attacked from outside three times**, by programs that share nothing with the core. Each attack found faults in the repairs of the one before. The third found that the order of two lines, the names of functions or a second use could decide
  whether a program with lambdas that call each other was accepted. All that was found is repaired and has tests, or is named as open, `docs/language.md` 13.4. **Nobody else has looked at the third repairs, so the last gate of the core is not closed.**
- **Open in the core:** the list of needs is incomplete for two kinds of functions, `<T>` has two gaps, and refusing a program without an end can take 26 seconds. A lone number in recursion is an `int` or a `float`; beside another type it needs a written one.
- **On paper only:** data, sharing, globals, bits (`docs/language.md` 8). **Only an idea:** classes, exceptions, coroutines, `const`, lists of types.
- **Ready for the view:** the core is a library that runs in a browser, also with a time limit; `check --json` has the lines, expressions, wires, types, conversions and needs, also for a text with errors; `changes` lists the types that an edit changed.
- **Not built:** strings, lists, records and everything else beyond the core, the importer into the language, the interfaces of libraries, the view, editing.

## Try the core

Needed: Node 24, and a C++20 compiler for `build`. There are no packages to install.

```
cd atto2/core && npm test
node atto2/core/src/cli.ts run atto2/core/examples/same.atto
node atto2/core/src/cli.ts run atto2/core/examples/mandelbrot.atto
```

## Build and test the two C++ programs

Needed: CMake 3.25 or newer, Ninja, Python 3, a C++20 compiler (g++ 15.2 was used), and an unpacked LLVM release with Clang's
headers and libraries (23.1.8 was used, from the official release page). Nothing is installed.

```
cmake -S atto2/mapper -B build/mapper -G Ninja -DATTO_LLVM=<LLVM folder>
ninja -C build/mapper && ctest --test-dir build/mapper

cmake -S atto2/resolve -B build/resolve -G Ninja -DLLVM_ROOT=<LLVM folder>
ninja -C build/resolve && ctest --test-dir build/resolve
```

The mapper also builds without `ATTO_LLVM`; then it has `gen`, `fmt` and `check --lines-only`.

```
build/mapper/atto-kernel import file.cpp -o file.kernel -- -std=c++20 -Iinclude     C++ to kernel
build/mapper/atto-kernel gen file.kernel -o file.cpp                                kernel to C++
build/mapper/atto-kernel check file.kernel -- -std=c++20 -Iinclude                  does C++ read these lines the same way?
build/mapper/atto-kernel check-laws file.cpp -- -std=c++20 -Iinclude                both directions, and what stays closed
build/resolve/resolve marked file.cpp -- -std=c++20 file.cpp                        erase what is marked /*?*/, print the answers
```

`tests/corpus.py` in `mapper` and `corpus.py` in `resolve` run a whole code base.

## Limits of the mapper

- It does not accept all of C++. Two of four rounds of new code and an independent check each found a form that it refused. These are repaired; others are likely. It then reports the file and writes nothing.
- Code with `#if` or macros in the middle of a construct stays closed: up to 4% of the tokens in single libraries.
- The line form does not keep the layout. A program that depends on its own line numbers can change or stop compiling.
- Module interfaces must be compiled before a file that imports them; the tool does not do that. Windows code, CUDA and OpenMP were not tried.
