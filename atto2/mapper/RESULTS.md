# Results of the mapper

Every number here was measured with this program, on one machine with 32 threads, 12 processes at a time, Clang 23.1.8 and
the C++ library of GCC 15.2. Terms are those of `../docs/kernel.md`: L1 and L2 in 12.1, *opaque* in 13.

## In short

- 2,795 files of 19 code bases were tried (one of them a second time with other flags, not counted here). Clang accepts
  2,620. **L1 holds for 2,620 and L2 for 2,619.** The one that fails checks its own line numbers.
- **The laws do not hold for everything that Clang accepts.** An independent check found three short, ordinary forms of C++ that
  stopped the import of a whole file, none of which was in these corpora. They are repaired, see "The independent check".
  It is likely that more such forms exist.
- **0.96% of their 4,163,573 tokens are opaque.** In the 11 code bases that nobody here had looked at it is 1.13%. The
  share is uneven: 0.00% to 2.57% by code base, and more in single libraries: {fmt} has 4.03% without the copy of GoogleTest that
  makes up 43% of its tokens, and the headers of libstdc++ 15 have 3.36%.
- **The first run on unseen code was not clean.** Of 11 code bases, four had failures, 9 files of 2,309. Three were faults
  of the importer, two of these an endless loop; six were faults of the measurement. The last three code bases, run after
  all fixes and with nothing changed since, held on 305 of 305.
- Object code of generated C++: 262 of 275 comparisons with Clang or g++ could be made. In 256 the bytes are equal, in 81
  of those only after `__LINE__` was made constant and in 20 after a second constant. The other 6 differ, and the
  difference is line and column numbers that end up in the program.
- **The kernel does not keep the layout, so a program can see that it was generated**: by `__LINE__`, by
  `std::source_location`, by the lambda positions in `__PRETTY_FUNCTION__`. This is a property of the design.

## Test runner

`ctest` on a clean build, 28 s:

| Suite | Result |
|---|---|
| unit tests of the parts without Clang | pass |
| feature files, laws and recorded lines | 22 of 22 |
| vectors of the definition | 40 of 40 |
| regressions, laws and recorded lines: counterexamples of the attack, what the corpora and the check found | 54 of 54 |
| modules: interface, partition, implementation, header unit, private fragment | 6 of 6, no `raw` |
| random kernels, L2 | 300 of 300; 33,812 lines |
| damaged kernels, `check` | 3,000 of 3,000 |
| a comment put between two random tokens of the feature and regression files | 1,500 of 1,500; 9 of them refused by Clang |

The recorded lines in `tests/expected` came from this program. They guard against change; without them a result that is all `raw` would
have passed.

A damaged kernel is a random one with a line changed, moved or removed. The question is whether `check` stays silent on a
file that C++ reads differently. Of 3,000: 1,283 came back as the same lines, 803 were refused by the line rules, 694 by Clang,
and 220 were reported with the reading of C++, which held both laws each time.

## The independent check

Somebody else built the program from scratch, repeated all 20 corpus runs with identical counts, ran `gen` without LLVM in an empty
folder on the written kernels alone (722 of 722 files gave the same bytes), and looked for files that break it.

| Found | Before | Now |
|---|---|---|
| a comment before the `;` of a statement under a head without braces: `if (a) a++ /*c*/ ;` | L2 broken, no import | the comment follows the whole construct; `kernel.md` 6 had no rule for it |
| an enum whose keyword stands in a macro: `MY_ENUM(color) { red, green };` | importer failed | `type` with `val` children |
| a lambda with statements in an alias: `using T = decltype([] { f(); g(); });`, also in `goto` | importer failed | stays in the text and counts as hidden, as `kernel.md` 8 says |
| in the last two cases one line stopped the whole file | no fallback | an item whose lines break the line rules becomes `raw` |
| braces of a type from macros: `struct M BEGIN int a; END;` | a `decl`, not counted as opaque | `raw` |
| the text of `#define` lines was in no column | not counted | the column *#define* |
| the suites `features` and `regressions` did not look at the lines | | recorded kernels |
| a splice inside the marker of a comment (`/`, backslash, line end, `/`) breaks L1 | reported | the same; nobody writes this |

**The new comment test found three more faults, all repaired:** two `//` comments around the `;` before an `else`; a comment between an attribute
that Clang does not know and a brace, `if (x) [[a::b]] /*c*/ { }`, where the generated file had one brace too many; and a comment between
the two brackets of such an attribute. The last two came out only in runs of 20,000, which `ctest` does not do. A block whose first token is not
its brace is now `raw`. The final version held on 60,000 of 60,000 with three other seeds (274 of them refused by Clang). In real files of 7 code bases, where the check had 27 failures in 1,164 comments,
there are now none in the same 1,164, and none in 2,315 others; 11 of these 3,479 were refused by Clang.

**After the repair all 20 corpus runs were repeated**: every verdict and every count is the same as before, and so is every one of the 2,649 kernels, byte for byte. The last two repairs came after
that; the 6,259 kernels of all corpora on this page were made again and are the same. So the tables below and the
comparison of object code, which was not repeated, are not affected by the repair.

Code that this program had not been tried on before the check, final version. The first seven rows are from the check, which found the fault
with the enum in the 700 headers. The last row was drawn afterwards, and is the first run of the repaired program on new code:

| Code | Tried | Accepted | L1 / L2 | Tokens | Opaque |
|---|--:|--:|--:|--:|--:|
| glslang, shaderc | 147 | 135 | 135 / 135 | 600,805 | 1.12% |
| SPIRV-Tools without `opt` | 585 | 201 | 201 / 201 | 234,005 | 0.00% |
| libstdc++ 15 headers | 809 | 605 | 605 / 605 | 1,161,596 | 3.36% |
| GoogleTest, own sources | 157 | 156 | 156 / 156 | 407,759 | 1.78% |
| Eigen 3.3.7 `src` | 272 | 176 | 176 / 176 | 514,014 | 0.00% |
| spdlog, TBB, CLI11, httplib, FastFlow | 620 | 281 | 281 / 281 | 547,557 | 1.36% |
| 700 headers of LLVM, Clang, MLIR, LLDB at random | 700 | 687 | 687 / 687 | 520,962 | 0.25% |
| Sum | 3,290 | 2,241 | 2,241 / 2,241 | 3,986,698 | 1.55% |
| 1,400 other headers of the same projects | 1,400 | 1,369 | 1,369 / 1,369 | 1,155,261 | 0.11% |

Many refusals come from include flags that were not tuned. The Eigen row says little, since its include guards made most of the text inactive.

## Corpora

Final version of the program. *Macro* is text in `mac` lines, *short* is bodies of lambdas left in a text, *inactive* is code that
the preprocessor skips; none of these three counts as opaque. *#define* is the text of macro definitions, in the table below them. *Wall* is the time for the folder, both laws included.

### Code of this repository and the folders used in the design round

| Code | Tried | Accepted | L1 | L2 | Tokens | Opaque | Macro | Short | Inactive | Wall |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| `src`: compiler | 27 | 27 | 27 | 27 | 90,142 | 0.00% | 0.00% | 0.31% | 0.00% | 2 s |
| `src`: editors, runtime, old code | 25 | 22 | 22 | 22 | 28,501 | 0.00% | 0.00% | 0.27% | 5.13% | 2 s |
| `tests` | 1 | 1 | 1 | 1 | 39,969 | 0.00% | 36.44% | 0.00% | 0.00% | 1 s |
| Emscripten WebGPU bindings | 1 | 1 | 1 | 1 | 9,138 | 0.00% | 3.78% | 0.00% | 0.13% | 1 s |
| Emscripten WasmFS | 42 | 36 | 36 | **35** | 31,410 | 0.00% | 1.99% | 1.70% | 0.48% | 2 s |
| libc++ sources | 112 | 85 | 85 | 85 | 116,014 | 0.03% | 0.98% | 0.13% | 12.25% | 4 s |
| libc++abi | 32 | 29 | 29 | 29 | 54,314 | 0.54% | 0.45% | 0.12% | 4.40% | 1 s |
| libc++abi, exceptions off | 32 | 30 | 30 | 30 | 59,242 | 2.24% | 0.43% | 0.11% | 6.75% | 1 s |
| SPIRV-Tools `opt` | 111 | 110 | 110 | 110 | 261,131 | 0.00% | 3.16% | 0.54% | 0.65% | 23 s |

This code was used while the program was written, so these are not first runs. Earlier versions had 2.62% opaque in the editors
(a directive in the body of a lambda) and 2.32% in libc++abi without exceptions.

The WasmFS file has a `static_assert` on `__LINE__`; its generated C++ is refused. The three editor files that Clang refuses do not
compile with any compiler: one uses an interface that Dear ImGui removed, two are unfinished.

### Code that nobody here had looked at

Official release archives. The program was frozen before each round and run once; *first run* is that run.

| Code | Round | Tried | Accepted | First run L1 / L2 | Final L1 / L2 | Tokens | First run opaque | Final opaque | Macro | Short | Inactive | Wall |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| FTXUI 7.0.3 | 1 | 276 | 272 | **270 / 270** | 272 / 272 | 208,435 | 0.17% | 0.17% | 11.38% | 2.18% | 0.66% | 27 s |
| Ninja 1.13.2 | 1 | 119 | 109 | 109 / 109 | 109 / 109 | 140,377 | 0.20% | 0.20% | 26.09% | 0.02% | 8.21% | 6 s |
| Catch2 3.16.1 | 1 | 405 | 397 | **397 / 396** | 397 / 397 | 224,396 | 0.91% | 0.91% | 19.00% | 0.41% | 4.54% | 29 s |
| Taskflow 4.1.0 | 2 | 132 | 119 | 119 / 119 | 119 / 119 | 298,917 | 0.01% | 0.01% | 19.01% | 2.72% | 0.17% | 29 s |
| {fmt} 12.2.1 | 2 | 71 | 60 | **56 / 56** | 60 / 60 | 348,727 | **23.22%** | 2.57% | 14.61% | 0.10% | 6.16% | 9 s |
| concurrencpp 0.1.7 | 3 | 127 | 118 | 118 / 118 | 118 / 118 | 119,367 | 0.00% | 0.00% | 1.24% | 1.75% | 0.20% | 14 s |
| nlohmann/json 3.12.0 | 3 | 125 | 108 | 108 / 108 | 108 / 108 | 304,513 | 0.56% | 0.56% | 31.57% | 0.23% | 6.63% | 15 s |
| Abseil 20260817.0 | 3 | 873 | 821 | **819 / 819** | 821 / 821 | 1,440,229 | 1.73% | 1.73% | 23.22% | 0.36% | 3.77% | 112 s |
| Google Benchmark 1.10.0 | 4 | 111 | 109 | 109 / 109 | 109 / 109 | 100,882 | 0.28% | 0.28% | 22.21% | 0.58% | 7.94% | 14 s |
| yaml-cpp 0.9.0 | 4 | 116 | 112 | 112 / 112 | 112 / 112 | 208,421 | 0.34% | 0.34% | 39.61% | 0.03% | 0.88% | 7 s |
| FunctionalPlus 0.2.28 | 4 | 89 | 84 | 84 / 84 | 84 / 84 | 138,690 | 0.36% | 0.36% | 26.85% | 2.23% | 0.24% | 17 s |

What the first runs found:

| Code | Files | Cause | Whose fault |
|---|--:|---|---|
| FTXUI | 2 | `0b1000'0000`: Clang's raw lexer ran with the options of an older language | measurement |
| Catch2 | 1 | `CHECKED_ELSE(x) { .. }`: one invocation gives a statement and the head of the next | importer |
| {fmt} | 4 | a spliced line before a comment was counted into the comment | measurement |
| {fmt} | - | an empty macro before a directive took the following namespace into `raw`: 23.22% opaque. Also macros that define helper functions with bodies | importer |
| Abseil | 2 | a function-like macro in an `#if` condition: **endless loop**, stopped after 300 s | importer |

*Measurement* means that the generated file was right and the comparison wrong. These changes made the comparison agree with
Clang's own compilation; they let no difference through that a compiler would see.

Files that Clang refuses are mostly headers that do not stand alone, files for another system, and tests whose third-party
headers were not installed. They were not repaired.

### Macro definitions

Tokens in `#define` lines. They are kept as text and are code that no graph shows, but not opaque by the definition: 71,987 of 4,163,573
tokens, 1.73%; in the unseen code bases 1.97%. Most of all in {fmt} 5.66%, nlohmann/json 4.58%, Catch2 4.42%, the WebGPU bindings 4.22% and
Google Benchmark 3.42%.

### Causes of opaque tokens

The 11 unseen code bases together, 39,767 of 3,532,954 tokens:

| Tokens | Share | Cause |
|--:|--:|---|
| 21,197 | 0.60% | a macro supplies part of a statement |
| 9,539 | 0.27% | a directive inside a construct |
| 7,856 | 0.22% | hidden: a body inside a macro argument |
| 1,175 | 0.03% | a brace, a namespace end or an `else` from a macro; `asm`; a directive before `else` |

The first cause is nearly all one form: a sort by pattern, over all corpora and not exact, gives 1,103 statements with about
20,300 tokens to `EXPECT_EQ(a, b) << "text";`. `NOTES.md` proposes a change of the format for it. In {fmt} the largest cause is
directives inside a construct (4,404), then hidden bodies (3,600).

**The macro column matters as much as the opaque one.** In code bases with many tests 11 to 40% of the tokens are in `mac`
lines. They are text that C++ checks, and not opaque by the definition, but the mapper sees no structure there.

### Time

Summed over the files of the largest code base (821 files, 1.44 million tokens): Clang 660 s, tree to lines 0.41 s, lines to
C++ 0.03 s. The mapper costs nothing that can be noticed; the cost of an import is one Clang parse with all includes, about
0.8 s for a file there. Checking both laws takes two parses.

## Generated C++ against its source: object code

`tests/compare_objects.py` compiles the source and the generated file under the same name with the same flags and `-O2 -g0`, and
compares the object files byte for byte. Files are drawn at random with a fixed seed: up to 12 of each of 18 code bases with Clang,
up to 6 of each of 12 with g++.

| Outcome | Clang | g++ |
|---|--:|--:|
| Files | 203 | 72 |
| Same bytes | 106 | 49 |
| Same bytes once `__LINE__` is constant | 66 | 15 |
| Same bytes once `__builtin_LINE()` is constant too | 16 | 4 |
| Different | 4 | 2 |
| Not comparable: the source itself needs distinct line numbers to compile | 11 | 2 |

These numbers are from the version before the repair of the independent check; the kernels of all these files are unchanged.
The check repeated part of the Clang comparison with the same outcomes, and drew 165 other files: 151 the same, 9 not comparable, 5 different
only in the positions of lambdas.

All 18 sampled files of the compiler in `src` give the same bytes without any constant, and so do all 16 of the editors.

**The measure was changed once.** At first only `__LINE__` was made constant, and with Clang 20 files were different. `assert` of the C
library used here takes the line from `__builtin_LINE()`, so a second constant was added; the sample stayed the same. In that
run 9 editor files also did not compile, because the script passed relative include paths; that is fixed.

The 6 that still differ were compared as assembly:

- Clang, 4 files: `__PRETTY_FUNCTION__` holds `(lambda at file:line:column)`. With these positions masked, every line of the
  assembly is equal except the lengths of 4 such strings.
- g++, 2 files: the only differing lines are the numbers of `std::source_location` values.

The 13 that cannot be compared use macros that build names from `__LINE__`. For them the evidence is L1 and the acceptance of the
generated file by Clang, not object code.

## What this does not show

- The unseen code is libraries and their tests, for one system. No code for Windows, no CUDA, no OpenMP. Code with many macros of its
  own may be far more opaque than any average here: one file of {fmt} has 45% of that corpus' opaque tokens.
- Modules were tested on six small files and on two interface files of Taskflow. The other module files there need
  parts that did not compile here.
- L2 says that an import is stable. It does not say that the lines are good to read or to edit; nobody was asked.
- Edits were tested only as random damage, not as work on real code.
- An earlier version was compared with the independent prototype of the design round: equal lines on all files of the compiler and
  its test, 4 of 9,647 lines different on one large file of Dear ImGui, all of them invocations that are a whole declaration.
  This was not repeated with the final version.

## Archives

| Archive | SHA-256 |
|---|---|
| Dear ImGui 1.92.6 (headers) | `5b17c01f69545bde732b14936d89ce0f508adb83e8b56fa82448371845172bc3` |
| SDL 3.4.2 (headers) | `ef39a2e3f9a8a78296c40da701967dd1b0d0d6e267e483863ce70f8a03b4050c` |
| GoogleTest 1.18.0 (headers) | `6e3191c1455468b3fc35a417fb565c1c5071aee1b7e7f85e30cf48a98d37d8b5` |
| FTXUI 7.0.3 | `e7c62ffe19009759821b4f0f8df7f2a6fb83784c3a9f1477d81f56d3ee723c88` |
| Ninja 1.13.2 | `974d6b2f4eeefa25625d34da3cb36bdcebe7fbce40f4c16ac0835fd1c0cbae17` |
| Catch2 3.16.1 | `d16bd1b8b2364918bd472cb216394acb93bde6784890df0d91bccfb3f28d777d` |
| Taskflow 4.1.0 | `2107f90e315e48a676922010b036357ff2b0c6b9160ce17fa9396e5860b1d715` |
| {fmt} 12.2.1 | `449374d74f31b67796dece454d59b93e6f1538efcce0e9ac78000c98142c139e` |
| concurrencpp 0.1.7 | `049f3e83ad1828e0b8b518652de1a3160d5849fdff03d521d0a5af0167338e89` |
| nlohmann/json 3.12.0 | `4b92eb0c06d10683f7447ce9406cb97cd4b453be18d7279320f7b2f025c10187` |
| Abseil 20260817.0 | `f7e05179df39c45434cad433f5783840bb3788ef322976f9138bc6b72b3a107d` |
| Google Benchmark 1.10.0 | `acc5c7c0fbed855c4aaa2d7c3c36fb82b0c15c28f4e151e3f679c2fc0aa404af` |
| yaml-cpp 0.9.0 | `25cb043240f828a8c51beb830569634bc7ac603978e0f69d6b63558dadefd49a` |
| FunctionalPlus 0.2.28 | `8864a3e9bebde6ebed71b49ac2a036cedf9ae0f02ce758bc28c21e6a2ae15803` |

A stand-in was written for one generated font header of the editor, and the configuration header of Catch2 was made from its template.
