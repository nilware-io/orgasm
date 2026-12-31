# Notes on the mapper

`atto-kernel` is the implementation of `../docs/kernel.md`. This file holds what the definition leaves open and how it was
decided, what the definition says that turned out to be a problem, and how the program is built. Results are in
`RESULTS.md`.

## Build and run

```
cmake -S atto2/mapper -B build -G Ninja -DATTO_LLVM=<unpacked LLVM 23 release>
ninja -C build && ctest --test-dir build

build/atto-kernel import file.cpp -o file.kernel -- -std=c++20 -Iinclude
build/atto-kernel gen file.kernel -o file.cpp
build/atto-kernel check file.kernel -- -std=c++20 -Iinclude
build/atto-kernel check-laws file.cpp -- -std=c++20 -Iinclude
python3 tests/corpus.py --atto build/atto-kernel --jobs 12 --result out.json some/folder -- -std=c++20 -Iinclude
python3 tests/compare_objects.py --atto build/atto-kernel --compiler clang++ out.json
```

Without `ATTO_LLVM` the build has `gen`, `fmt` and `check --lines-only`, and links nothing but the C++ library. The
compiler's own headers are found in the LLVM folder that was configured; `ATTO_RESOURCE_DIR` in the environment
replaces that path.

## Parts

| File | Holds | LLVM |
|---|---|---|
| `tokens` | the lexer; directives and inactive regions as one token each | no |
| `kernel` | the table of kinds, reading and printing a unit, the line rules of 12.2 | no |
| `gen` | kernel to C++ | no |
| `count` | the numbers of section 13 | no |
| `items.h` | the tree that the importer takes from Clang: kinds and offsets, never text | no |
| `build` | tokens and tree to lines, with the fallback to `raw` | no |
| `clang_outline` | runs Clang and writes the tree; also Clang's raw lexer for L1 | **yes** |
| `import` | both laws on one file | through `clang_outline` |

`clang_outline.cpp` is the only file that includes an LLVM header. The second import of L2 gives Clang the generated text
under the name of the original file, so includes and `__FILE__` work and nothing is written to disk.

## Decisions where the definition is silent or unclear

| # | Section | Question | Decision |
|---|---|---|---|
| 1 | 1.1 | A carriage return without a line feed | becomes a line end too, as Clang reads it |
| 2 | 1.2 | How a program tells `\| ` from `\|=` after reading | two different characters inside the text; no guess from the content |
| 3 | 3.1, 9 | `DECL(x);` in a function, where the invocation is the whole declaration | `mac`, as at namespace scope. The prototype wrote `let` there |
| 4 | 3.2 | `;` alone in a class, where Clang has no node | `nop`, as in a function |
| 5 | 3.2 | An attribute that Clang does not know is missing from its tree | read from the tokens; it is an `attr` line like any other |
| 6 | 5.3 | `if (x) [[unknown]] { }`: Clang's tree looks like `if (x) { }` | the tokens decide: `if~`, `attr`, `block` |
| 7 | 6 | A comment between `}` of a type and its declarators | last child of the type, because a text may not begin with a comment and nothing may stand before `tail` |
| 8 | 6 | A comment before `else if` where the condition has comments of its own | the table is followed: it moves behind them. Then the *order* of comments differs, so L1 compares them as a set; `corpus.py` counts such files |
| 9 | 7 | One skipped region that holds several branches (`#if 0 .. #elif 0 .. #else`) | one `off` for each branch and `pp` for the directives between them |
| 10 | 7 | A comment on the line of a closing directive, before its `#` | belongs to the inactive region |
| 11 | 8 | "contains the tokens `{ ... }`": is a marker without `lam` an error? | yes, unless it stands behind `(`, `,` or `{`, where only a macro argument can have it |
| 12 | 8 | A directive in the body of an opened lambda | an ordinary line there. The prototype made the whole item `raw` |
| 13 | 9 | When an invocation "supplies the head" of a function | when it supplies the name and the closing parenthesis of the parameters. `API void NAME(x)() {` is an `fn` |
| 14 | 9 | An invocation that supplies whole statements and then a head (`CHECK(x); if (x)`) | one `mac+` or `mac~` line |
| 15 | 9 | An invocation that supplies nested heads (`if (..) for (..)`) | one `mac+` or `mac~` line, if exactly one body is written in the source behind it |
| 16 | 9 | `_Pragma("..")` written directly | `mac`, like a macro that gives one |
| 17 | 9 | **An invocation that expands to nothing** and is no attribute | see below |
| 18 | 10, 11 | An item that begins here and ends in an included file | `raw` up to the next `;`; its neighbours stay lines |
| 19 | 12.2 | Where the C++ of `check` stands, for relative includes | beside the kernel file, or where `--cpp` says |
| 20 | 13 | Whether inactive tokens in `raw` count as opaque | yes. They are also listed under *inactive* |
| 21 | 13 | Tokens of a `mac` line | the text only, without the braces that `mac+` adds. The prototype counted them, so its shares are higher |
| 22 | 6 | A comment before the `;` of a statement under a head without braces | now in `kernel.md`: behind the whole construct, or before an `else` like any comment there |
| 23 | 12.2 | How the line rules know an enum whose keyword comes from a macro | they do not: only a text that names a `class`, `struct` or `union` outside parentheses, without `enum`, is refused as the parent of `val` |
| 24 | 11 | An item whose lines break the line rules | `raw`, like an item without the expected shape. The check runs for every item, not only at the end |
| 25 | 6 | A comment behind an attribute that Clang does not know | a `note` line after the `attr` line, since a text may not begin with a comment |

**Invocations that expand to nothing (17).** Clang has no node for them, and the tokens alone do not say whether
`EXPORT` in front of `void f()` is part of the head or a line. The rule is: it is a `mac` line of its own if a `;` follows
it, if a directive follows it, if it is the last thing in its scope, or if the next statement must begin with its own
keyword (`return`, `if`, a brace). Otherwise it stays at the start of the next text. Under a head without braces the
enclosing item is `raw`, as section 9 says for `_Pragma`.

Without the directive clause, one empty macro before an `#endif` made the whole following namespace `raw`. That was 23% of
the `{fmt}` corpus.

## Where the definition should change

The three gaps that the independent check found are closed in `kernel.md`. Nothing of the following is done. The format is followed as written, and the shares in `RESULTS.md` include all of it.

1. **`CHECK(x) << "text";` is `raw`.** The macro supplies an `if`, a `switch` or a loop, so the rest of the statement is not an
   expression. Test code of the GoogleTest kind is full of it, and it is the largest cause of opaque tokens in the
   corpora. It has no statements inside, so it needs only a wider `mac`: a statement that *begins* with an invocation,
   has no braces and ends in `;`.
2. **`TRY { .. } CATCH(...) { .. }` and `IF_X(a) { .. } else { .. }`** with macros for the keywords are `raw` with everything
   inside. Libraries that also build without exceptions write all their handlers so. A dependent form of `mac+`
   would open them.
3. **`BENCHMARK("x") { .. };`**: the macro ends in the head of a lambda. The same `mac+` with a `;` behind it would do.
4. **A directive in a list of initialisers** makes a whole table `raw`. The effect on reading is small; the count is not.
5. **6, table:** "before `else`, after a braced body: first child of the `else` or `elif`" lets a comment pass the condition of an
   `elif`, against the sentence above the table (a comment crosses only punctuation that the generator prints).
6. **14:** "Lambdas inside macro arguments are not opened" is the whole of *hidden* in every corpus.

## Limits of this implementation

- Everything in section 14 of the definition.
- Module interfaces must be compiled before a file that imports them. `import` does not do that.
- `put` and ids are only read and printed; carrying ids over an edit is not part of this tool.
- A `mac+` or `mac~` whose macro ends in an `if` can take a following `else`. The line rules cannot see that; the comparison
  with Clang does.
- If L2 fails, the whole file is refused. Making only the item `raw` whose lines came back different is possible and not done.
- A splice inside the marker of a comment breaks L1.
- `check` stops at the first line that C++ reads differently.
- OpenMP and SEH constructs become `raw`; no file in any corpus had one, so this was not tested.
