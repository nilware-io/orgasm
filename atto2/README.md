# atto 2 (research)

A study of what attolang could become: a language that maps 1:1 to C++20 in both directions, edited as a graph. This folder holds
the design, the definition of the file format, and two prototypes that test the two riskiest claims. Nothing here is used by the
rest of the repository.

| Folder | Holds |
|---|---|
| `docs/design.md` | the design, what was measured, what was refuted, and the plan that follows |
| `docs/kernel.md` | the exact definition of the *kernel*: C++20 written one construct per line |
| `mapper/` | `atto`: C++ to kernel and back. `RESULTS.md` has the numbers, `NOTES.md` the decisions |
| `resolve/` | the two-way resolve: a solver for missing types that asks Clang, and the test of it on real code. `RESULTS.md` has the numbers |

```
fn int f(int x)             |  int f(int x) {
  if~ (x > 0)               |    if (x > 0)
    return g(x)             |      return g(x);
  return 0                  |    return 0;
                            |  }
```

## Build and test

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
build/mapper/atto import file.cpp -o file.atto -- -std=c++20 -Iinclude     C++ to kernel
build/mapper/atto gen file.atto -o file.cpp                                kernel to C++
build/mapper/atto check file.atto -- -std=c++20 -Iinclude                  does C++ read these lines the same way?
build/mapper/atto check-laws file.cpp -- -std=c++20 -Iinclude              both directions, and what stays closed
build/resolve/resolve marked file.cpp -- -std=c++20 file.cpp               erase what is marked /*?*/, print the answers
```

`tests/corpus.py` in `mapper` and `corpus.py` in `resolve` run a whole code base.

## What works

- **The mapper.** All 2,620 files that Clang accepts, from 19 code bases, keep every token on the way to the kernel and back; 2,619 also give
  the same lines again. The other one checks its own line number. 0.96% of the tokens are *opaque*: kept, but closed to the graph.
- **The generator** needs no LLVM. In a sample of 262 comparisons, generated C++ compiled to the same object code as its source, except
  for line and column numbers.
- **The solver** gives the same answers in every order of questions, in about a millisecond per function, and it runs several kinds of
  type function backwards on real templates.

## What does not

- **The solver must not fill in types by itself.** On code it had not seen, 38.5 of 1,000 filled-in answers compile and change an overload, or
  the type or value of an expression; the limit was 1. It fills 34.1% of what `auto` cannot; the limit was half. So answers are only offered, and only in graphs
  drawn by hand. `docs/design.md` has the consequences.
- **The mapper does not accept all of C++.** Two of four rounds of new code and an independent check each found a form that it refused. These, and three
  more that random comments brought out, are repaired; others are likely. It then reports the file and writes nothing.
- Code with `#if` or macros in the middle of a construct stays closed: up to 4% of the tokens in single libraries.
- The kernel does not keep the layout. A program that depends on its own line numbers can change or stop compiling.
- Module interfaces must be compiled before a file that imports them; the tool does not do that. Windows code, CUDA and OpenMP were not tried.

## What does not exist yet

The editor, the surface forms (`wire`, `grab`, `$_` in a file, `meta`), carrying an edit of the C++ back into them, the link from concept
graphs, and the builds for desktop and web. `docs/design.md`, H.2, has the order.
