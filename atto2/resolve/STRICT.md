# Results with strict conversions

**The marker and the solver of this test are given up.** atto writes conversions as `to<T>(e)` and has its own checker (`../docs/language.md`). The results are kept as they were.

The idea under test, from `STRICT_RULE.md`: *if every silent C++ conversion has a visible marker, a use without one says its type exactly, and
the solver becomes both safe and useful.* **As it was stated it is wrong: a use without a marker does not always say its type.** `x == 3` has no marker for an `int` and none
for a `std::optional<int>`. Read more carefully, the idea gives this:

- **Safe on complete text.** With all markers there and the careful reading, no answer was harmful on any of 16 code bases, 4 of them new to the rules. The same solver without
  markers has 8 to 71 harmful answers in 1,000.
- **Not more complete.** It fills about as much as the old rules or less, and misses the limits for filling on four of the five outside groups.
- **It depends on somebody who knows the types.** The importer worked out where the markers stand from the types that were then erased. Without that information the answers are those of the
  old rules.
- **A forgotten marker is always found if both types are known. Next to an open type it is not**: 3.7% of these mistakes on outside code fill a wrong type that changes the
  program, and nothing is reported.

**What this supports:** showing in imported code where C++ converts, and an error for a silent conversion between two known types. **What it does not support:** filling open types without
asking while a person draws a graph and has to remember the markers. There the answers can be offered.

## Stop criteria

Variant **bare**: `$to(e)` without any type, the one the limits apply to. **Bold** misses its limit.

| Criterion | Own | WasmFS, WebGPU, ninja | LevelDB, Box2D | RE2, JsonCpp | tinyxml2, double-conversion, pugixml, Catch2 | Clipper2, benchmark, lunasvg, snappy |
|---|--:|--:|--:|--:|--:|--:|
| at the third freeze this code was | made on it | seen | seen | seen | seen | **new** |
| sets that differ between orders | 0 of 4,357 | 0 of 6,970 | 0 of 9,443 | 0 of 6,670 | 0 of 9,858 | 0 of 6,687 |
| harmful in 1,000 (limit 1): run 1 | 0 of 1,998 | 0 of 1,913 | 0 of 4,912 | 0 of 2,612 | 0 of 2,937 | 0 of 2,119 |
| run 2 | 0 of 1,039 | 0 of 691 | 0 of 2,439 | 0 of 1,099 | 0 of 1,254 | 0 of 771 |
| run 3 | 0 of 1,443 | 0 of 1,024 | 0 of 3,501 | 0 of 1,689 | 0 of 1,731 | 0 of 1,164 |
| locals exact, run 2 (at least 70%) | 84.1% | **63.0%** | 78.6% | 76.0% | 73.7% | 71.3% |
| parameters exact, run 3 (at least 30%) | **27.9%** (17 of 61) | **20.4%** (58 of 284) | 34.6% (82 of 237) | **22.6%** (31 of 137) | **29.6%** (256 of 864) | **21.2%** (31 of 146) |
| beyond `auto` filled, run 1 (at least 50%) | 52.0% | **35.6%** | 60.2% | **42.3%** | **36.4%** | **41.7%** |
| run 1 without exported parameters | 59.6% | **36.1%** | 74.6% | **46.0%** | **39.0%** | **47.2%** |
| beyond `auto` filled, run 3 | 55.1% | **22.9%** | 65.7% | **39.4%** | **31.9%** | **40.9%** |
| median ms, runs 2 / 3 (under 16) | 1.72 / 0.89 | 0.87 / 0.29 | 0.49 / 0.29 | 0.48 / 0.38 | 0.18 / 0.15 | 0.41 / 0.24 |

- **Zero is not proven to be under 1 in 1,000.** On the new code run 1 has 2,119 applied answers and none is harmful; a true rate of 1.4 would still give that one time in twenty.
  The rules were changed after each look at all the other code, so their zeros are no test. Harmful answers come in clusters, one function at a time.
- LevelDB with Box2D is mostly Box2D, which has few classes with operators.
- *Own* passes the half and misses the parameters. **No group passes everything except LevelDB with Box2D**, and there the old rules pass the filling limits too.

## What the careful reading costs

An independent check broke the first reading, in which every operator without a marker was exact. That reading is kept as the variant **trusting**; it gives the numbers of the second freeze again.
Each cell: *tuned* (the published rules) / *repaired* (see "A fault in the old rules") / *trusting* / *bare*.

|  | Own | WasmFS, WebGPU, ninja | LevelDB, Box2D | RE2, JsonCpp | tinyxml2, double-conversion, pugixml, Catch2 | Clipper2, benchmark, lunasvg, snappy |
|---|--:|--:|--:|--:|--:|--:|
| harmful in 1,000, run 1 | 6.3 / 7.7 / 0 / 0 | 38.5 / 38.6 / 0 / 0 | 10.2 / 10.3 / 0 / 0 | 18.8 / 19.1 / 0.4 / 0 | 21.3 / 22.9 / 2.2 / 0 | 17.5 / 18.4 / 0.4 / 0 |
| run 2 | 8.4 / 11.2 / 0 / 0 | 74.1 / 70.9 / 0 / 0 | 17.3 / 16.8 / 0 / 0 | 44.1 / 42.6 / 0.9 / 0 | 52.3 / 47.8 / 0 / 0 | 47.3 / 42.6 / 1.2 / 0 |
| run 3 | 7.5 / 8.7 / 0 / 0 | 38.7 / 37.4 / 0 / 0 | 12.8 / 12.4 / 0.3 / 0 | 22.8 / 22.4 / 4.9 / 0 | 45.4 / 44.5 / 1.6 / 0 | 32.5 / 30.6 / 0.8 / 0 |
| locals exact, run 2 | 76.0 / 78.7 / 88.0 / 84.1% | 63.0 / 63.7 / 66.7 / 63.0% | 79.7 / 84.3 / 83.2 / 78.6% | 72.6 / 73.8 / 81.1 / 76.0% | 77.8 / 80.0 / 79.3 / 73.7% | 69.4 / 71.4 / 77.1 / 71.3% |
| the ones beyond `auto` | 45.2 / 52.2 / 67.8 / 57.7% | 28.3 / 29.3 / 40.8 / 34.2% | 42.6 / 48.6 / 60.6 / 51.7% | 35.8 / 38.8 / 53.8 / 47.7% | 44.9 / 48.6 / 51.0 / 40.0% | 46.4 / 49.7 / 58.9 / 49.3% |
| parameters exact, run 3 | 37.7 / 41.0 / 27.9 / 27.9% | 25.7 / 27.1 / 27.5 / 20.4% | 40.1 / 39.2 / 36.7 / 34.6% | 32.8 / 33.6 / 26.3 / 22.6% | 38.7 / 39.2 / 32.8 / 29.6% | 31.5 / 31.5 / 27.4 / 21.2% |
| beyond `auto` filled, run 1 | 47.2 / 57.4 / 56.5 / 52.0% | 34.1 / 37.0 / 39.6 / 35.6% | 52.4 / 62.3 / 64.1 / 60.2% | 41.7 / 46.9 / 48.7 / 42.3% | 41.9 / 47.6 / 43.6 / 36.4% | 42.4 / 50.1 / 47.7 / 41.7% |
| run 3 | 50.1 / 55.1 / 59.9 / 55.1% | 22.4 / 23.2 / 27.6 / 22.9% | 64.2 / 69.3 / 71.9 / 65.7% | 35.3 / 37.5 / 44.7 / 39.4% | 39.9 / 40.7 / 36.8 / 31.9% | 41.4 / 42.9 / 47.0 / 40.9% |

- *Repaired* is the fair base line. **Against it, *bare* has no harm, and fills less in run 1 on every group.** For locals beyond `auto` it is better on four groups, equal on the newest and 9 points worse on
  tinyxml2 and the others.
- **The correction costs 4 to 7 points of the holes beyond `auto` in run 1**, and 6 to 11 points of the locals beyond `auto`. That is the price of not guessing at
  `x == 3`, `p == end` and `x = 7`.
- *trusting* is over the limit, in at least one run, on three of the four groups that were new when it was measured. Its wrong answers pass the strict check, so nobody would be told.

## What was wrong, and what is done now

Each line has one strict text and two types that fit it. The cases are tests now: `tests/two_types.cpp` is compiled with both types, and nothing may be filled in.

| Place without a marker | First reading | Now |
|---|---|---|
| `x == 3`, `x < y`, `x += y`, `x = 7` with an open `x` | the other operand's type | offered. Filled only if `x` is an open literal or an index, because then it is a number |
| `x` built from a marked number, then `x == 4L` | "it is a number", so `long` | the marker proves nothing: `std::optional<long>` is built from a number too |
| `p == end`, `b ? p : end` with pointers | exactly `end`'s type | `T*` or `const T*`; filled only if another use decides |
| `f(x)` without a qualifier | the parameter's type | offered, if the file has a function `f` for a class or an enum that C++ would find through the type of `x` |
| `f(p)` with `$_& p`, or `$_ p = "x"` | a pointer | offered: it can be an array |
| `T{x}` | element or first field | offered, if `x` can also be a constructor argument, a part of the field or the whole object |
| the parameter of a lambda given to a library | what the library passes | offered: the library converts without a trace in the text |
| `p + 7 + n` with an open `p` | `7` has the type of `n` | open until `p` is known |

The marker rule changed in two places. An enum or a class as an index has a marker, and so has every pointer conversion except `T*` to `const T*`. That adds
2 markers to the 4,284 of own code, WasmFS, WebGPU and ninja.

**More such places must be expected.** Each of the three rounds found some. Known and not covered: a friend function of a class template that was not used before this place, and a comparison operator
that does not return `bool`.

## What was run, and when the rules were frozen

| Freeze | `cat src/* \| sha256sum` | New code run after it |
|---|---|---|
| first: 2026-12-30 18:51:53 +0200 | `23f049158986cd9a613971ec3aefd1b331415d379d92b8f70ae3234d039db771` | LevelDB, Box2D |
| second: 2026-12-30 19:03:35 +0200 | `a65a7df9af49651bd4b2a66c19bac83d2d42583cb4677926f12fe476af0d313a` | RE2, JsonCpp; then, in the independent check, tinyxml2, double-conversion, pugixml and Catch2 |
| third: 2026-12-30 20:22:06 +0200 | `a312eed39e1c8ade3f40053c49fbdb6cbc3cdedee6245b87489675bfdb950286` | Clipper2, benchmark, lunasvg, snappy, downloaded after the freeze |

**All tables here are of the third freeze**, and the sources have not changed since. What the earlier rules gave on code that was new to them, harmful answers in runs 1 / 2 / 3:
first freeze on LevelDB and Box2D 1 of 5,044 / 0 of 2,582 / 1 of 3,831; second freeze on RE2 and JsonCpp 1 of 2,767 / 1 of 1,176 / **9 of 1,831**; second freeze on the four
of the check **7 of 3,200** / 0 of 1,353 / **3 of 1,927**.

| Code | Version | Functions probed |
|---|---|--:|
| `src` of this repository | | 542 |
| WasmFS, WebGPU bindings, ninja | as in `RESULTS.md` | 1,058 |
| LevelDB without tests, Box2D `src` | 1.23, 2.4.1 | 1,525 |
| RE2, JsonCpp | 2022-12-01, 1.9.6 | 1,060 |
| tinyxml2, double-conversion, pugixml, Catch2 | 10.0.0, 3.3.0, 1.14, 3.5.4 | 2,276 |
| Clipper2, benchmark, lunasvg, snappy, without tests | 1.4.0, 1.9.1, 2.4.1, 1.2.1 | 1,354 |

- **Not in any number**, for every variant alike: templates (783 function patterns in the six groups), `constexpr` functions and everything inside macros. 8 probes crash inside the program, seven of them in one
  file of Catch2; the cause was not looked for. `env_posix.cc` of LevelDB does not compile as C++20, two files of `src` as in `RESULTS.md`.
- Shuffles: 10 for *tuned*, *repaired*, *trusting* and *bare*, 2 for the others; 3 and 1 on Catch2, where one function takes a second for each solve. 8 processes at a time, Clang 23.1.8. Terms and columns are those of `RESULTS.md`.
- The markers are computed from the original program (`resolve markers`). For the second freeze they were compared with the throwaway counter behind `STRICT_RULE.md`: every marker
  of the counter was found, and one more in the three outside code bases. On own code 18 more are in files that share a name and overwrote each other in the counter's list.

## What a marker reveals

| Variant | The solver gets | That tells |
|---|---|---|
| **bare** | the places of the markers | at each place whether C++ converts. Where one type is erased, **the importer knew that only from the erased type** |
| trusting | the same, read as if every operator were exact | |
| target | also the type that the marker converts to | the answer, if the hole receives the value |
| source | also the type before the conversion | the answer, if the hole is what is converted |
| linked | the target only where Clang knows it while the hole is open | nothing more than *bare* |
| known | markers only where both types are known without the hole | nothing |
| forgotten, forgotten10 | *bare* without any marker that depends on a hole, or without a tenth of them; the solver believes the text | false exactness |
| nocheck | *bare*, without comparing the markers of the finished program | |

|  | Own | WasmFS, WebGPU, ninja | LevelDB, Box2D | RE2, JsonCpp | tinyxml2, double-conversion, pugixml, Catch2 | Clipper2, benchmark, lunasvg, snappy |
|---|--:|--:|--:|--:|--:|--:|
| beyond `auto`, run 1: *bare* / *target* / *source* | 52.0 / 53.3 / 54.4% | 35.6 / 38.9 / 44.2% | 60.2 / 62.1 / 63.4% | 42.3 / 49.0 / 50.8% | 36.4 / 41.1 / 43.4% | 41.7 / 44.8 / 46.5% |
| holes that *target* simply tells: exact there / in *bare* | 99: 100.0% / 77.8% | 176: 98.9% / 21.6% | 119: 100.0% / 43.7% | 262: 98.9% / 35.1% | 327: 99.4% / 21.7% | 123: 96.7% / 35.0% |
| all other holes: *target* / *bare* | 56.7% / 56.6% | 36.7% / 36.5% | 71.0% / 70.9% | 56.7% / 56.5% | 47.0% / 46.8% | 44.2% / 44.1% |
| holes that *source* tells: exact there / in *bare* | 516: 99.8% / 14.9% | 1,909: 99.5% / 2.0% | 529: 99.8% / 15.3% | 830: 98.8% / 11.6% | 1,235: 99.4% / 7.5% | 801: 99.1% / 5.7% |

- **A marker with a name helps where it is the answer, and hardly anywhere else.** So the marker has to be bare.
- *linked* equals *bare* in all 96,011 answers compared, and *known* equals *repaired* in all but 28, nearly all of them in Catch2; why these differ was not looked for. What does not come from the erased type is what Clang computes anyway.
  **The gain comes from presence, practically all of it.**
- **The strict check is not what makes it safe**: *nocheck* differs in 4 of 96,011 answers. The careful reading is.
- `tests/same_text.cpp` checks for a leak in the program: erased types that differ under one marked text must give one answer. It cannot see that the answer is wrong for one of them; `tests/two_types.cpp` does.

## Graphs drawn by hand

All markers of the function are written, and all local types and grab parameters are erased at once. Signatures and explicit template arguments stay. **This is imported code with its types removed,
not graphs that people drew**: a tool that had the types put the markers there.

| Run 5: *repaired* / *bare* | Own | WasmFS, WebGPU, ninja | LevelDB, Box2D | RE2, JsonCpp | tinyxml2, double-conversion, pugixml, Catch2 | Clipper2, benchmark, lunasvg, snappy |
|---|--:|--:|--:|--:|--:|--:|
| locals exact | 78.3 / 83.6% | 63.7 / 63.0% | 84.3 / 78.6% | 73.4 / 75.6% | 79.3 / 73.0% | 71.2 / 71.0% |
| locals: right type filled in or in the list | 87.3 / 87.1% | 71.6 / 72.1% | 89.9 / 88.9% | 83.1 / 84.5% | 82.3 / 84.7% | 78.5 / 79.9% |
| locals: one offer, and it is wrong | 1.6 / 3.0% | 2.8 / 3.3% | 1.8 / 2.3% | 3.7 / 4.0% | 2.9 / 4.9% | 4.8 / 5.5% |
| locals: nothing to offer | 8.2 / 9.2% | 18.1 / 23.7% | 4.4 / 8.7% | 6.5 / 11.3% | 5.9 / 9.8% | 9.3 / 13.4% |
| harmful answers, all kinds | 13 / 0 | 54 / 0 | 45 / 0 | 48 / 0 | 67 / 0 | 38 / 0 |
| locals and grabs beyond `auto` filled | 54.5 / 59.0% | 29.4 / 34.4% | 48.6 / 51.7% | 39.9 / 46.9% | 48.0 / 38.3% | 49.3 / 48.7% |
| functions filled completely | 48.7 / 57.7% | 48.8 / 53.3% | 58.0 / 57.1% | 56.8 / 59.8% | 67.9 / 60.5% | 56.1 / 54.1% |

- **As a source of offers both are about equal**: the right type is filled in or in the list for 72 to 89% of the locals on outside code. What strict text adds is a line between "the text says so" and "this
  would fit". On the first side no answer was wrong, on complete text.
- **A single offer can be wrong**, for 2 to 6% of the locals. It must look different from an answer.
- Of 147 grab parameters *bare* fills 67 and *repaired* 89. The type that the receiver passes is an offer now.

If the number types are erased as well (run 4), strict text completes fewer functions than the old rules on every group: a marked number says only "not the type wanted here". So a plain
number keeps its C++ type.

| Run 4: *repaired* / *bare* | Own | WasmFS, WebGPU, ninja | LevelDB, Box2D | RE2, JsonCpp | tinyxml2, double-conversion, pugixml, Catch2 | Clipper2, benchmark, lunasvg, snappy |
|---|--:|--:|--:|--:|--:|--:|
| locals exact | 78.7 / 78.2% | 64.2 / 58.7% | 84.1 / 73.3% | 73.4 / 70.3% | 78.6 / 68.5% | 71.2 / 64.9% |
| number types exact | 76.7 / 33.0% | 86.0 / 15.9% | 82.1 / 55.7% | 73.8 / 39.5% | 66.2 / 24.7% | 68.8 / 22.0% |
| harmful answers, all kinds | 18 / 0 | 77 / 0 | 53 / 0 | 57 / 0 | 93 / 0 | 45 / 0 |
| functions filled completely | 43.5 / 33.6% | 49.2 / 42.4% | 54.7 / 43.2% | 46.2 / 33.7% | 50.8 / 35.9% | 44.2 / 34.3% |

## One forgotten marker

Every function of run 5, once for each of its markers with only that one missing. *Both types known*: no hole is involved. *Next to a hole*: the converted expression or
its receiver is one. *Elsewhere*: the place depends on a hole further away, such as an operand in a sum. "Reported" means a report that the complete text does not give.

| Run 7 | Own | WasmFS, WebGPU, ninja | LevelDB, Box2D | RE2, JsonCpp | tinyxml2, double-conversion, pugixml, Catch2 | Clipper2, benchmark, lunasvg, snappy |
|---|--:|--:|--:|--:|--:|--:|
| mistakes | 951 | 2,772 | 1,121 | 1,737 | 1,864 | 987 |
| **both types known**: reported at the place | 397 of 397 | 377 of 377 | 414 of 414 | 591 of 591 | 826 of 826 | 283 of 283 |
| **next to a hole**: mistakes | 228 | 735 | 400 | 618 | 602 | 375 |
| reported at the place | 72.8% | 32.4% | 67.8% | 58.9% | 56.1% | 54.1% |
| reported at the variable, as uses that disagree | 13.6% | 8.3% | 11.8% | 15.7% | 18.6% | 14.1% |
| reported only somewhere else | 0.4% | 0.5% | 1.2% | 0.6% | 1.3% | 1.6% |
| **silent, and a wrong type that changes the program** | 0.9% (2) | 2.3% (17) | 6.2% (25) | 2.6% (16) | 3.7% (22) | 5.9% (22) |
| silent, a wrong type, same program | 0.0% (0) | 0.1% (1) | 0.8% (3) | 0.0% (0) | 0.0% (0) | 0.0% (0) |
| silent, nothing wrong is filled | 12.3% (28) | 56.3% (414) | 12.2% (49) | 22.2% (137) | 20.3% (122) | 24.3% (91) |
| **elsewhere**: mistakes | 326 | 1,660 | 307 | 528 | 436 | 329 |
| reported at the place | 71.8% | 10.2% | 72.0% | 69.9% | 73.6% | 49.5% |
| silent and harmful | 0 | 0 | 0 | 0 | 0 | 0 |

- **The careful reading does not help here.** `uint32_t i = 0` without its marker is a declaration that says `int`. The text is consistent and says something else than was meant. No check of the text can find that.
- A report "somewhere else" points at a place that is right. It is rare, and it is the worst sort of message.
- With number types erased (run 6) 13 to 73% of the mistakes next to a hole silently give the number another type, mostly without changing the program.

Many forgotten markers, harmful answers per 1,000 of runs 1 / 2 / 3:

| Runs 1 / 2 / 3 | Own | WasmFS, WebGPU, ninja | LevelDB, Box2D | RE2, JsonCpp | tinyxml2, double-conversion, pugixml, Catch2 | Clipper2, benchmark, lunasvg, snappy |
|---|--:|--:|--:|--:|--:|--:|
| old rules (*repaired*) | 7.7 / 11.2 / 8.7 | 38.6 / 70.9 / 37.4 | 10.3 / 16.8 / 12.4 | 19.1 / 42.6 / 22.4 | 22.9 / 47.8 / 44.5 | 18.4 / 42.6 / 30.6 |
| all forgotten | 9.7 / 12.1 / 10.3 | 20.4 / 46.5 / 34.6 | 4.6 / 12.4 / 5.1 | 9.8 / 50.1 / 15.0 | 11.6 / 50.4 / 11.2 | 7.9 / 53.3 / 12.1 |
| a tenth forgotten | 0 / 0 / 0 | 4.3 / 4.7 / 3.9 | 0.4 / 1.7 / 0.9 | 1.2 / 2.0 / 1.2 | 1.7 / 0 / 1.1 | 1.0 / 4.0 / 0.8 |
| none forgotten | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |

**With one in ten forgotten, the limit is exceeded on every outside group.** With all forgotten the harm is of the size of the old rules.

## Why the rest is open

*bare*, locals and grabs in run 5:

|  | Own | WasmFS, WebGPU, ninja | LevelDB, Box2D | RE2, JsonCpp | tinyxml2, double-conversion, pugixml, Catch2 | Clipper2, benchmark, lunasvg, snappy |
|---|--:|--:|--:|--:|--:|--:|
| no use says anything: tests, member calls, templates | 109 | 206 | 229 | 98 | 118 | 124 |
| one or more possible answers: an operator, `T*` or `const T*`, an array, a grab | 93 | 146 | 394 | 198 | 302 | 171 |
| every use that would say something is marked | 9 | 54 | 42 | 66 | 64 | 38 |
| refused by Clang, or uses disagree | 6 | 0 | 0 | 2 | 7 | 1 |

The second line is where a stricter language would help: a marker also at `T*` to `const T*`, and where the two operands of an overloaded operator differ. Neither was built or measured.

## A fault in the old rules

The published solver drops every overload in which an argument *of known type* goes to a `const T&`, because it asks Clang for the conversion in the wrong way. This has nothing to do with markers. *repaired* is
*tuned* with only this put right. The strict variants have the repair too; compared with *tuned*, they would get credit for it. `RESULTS.md` stays as published.

On the new code the old rules also gave answers that depend on the order: *tuned* in 27 sets and *repaired* in 20 of 43,985. `RESULTS.md` found none in its code. In LevelDB's `table` folder it comes from one line that lets
the last rejected use decide; it is not changed here. *trusting* and *bare* showed none.

## Limits of this test

- Markers inside macros, templates and `constexpr` functions are not tested; these are not probed.
- The harm measure needs a correct original program. For a graph drawn from nothing there is none.
- The traps were written by whoever wrote or checked the rules. The new code is the only part that nobody chose for its content.
- `tests/expected/strict.txt` was recorded from this program and then read; it guards against change and does not prove the rules.

## Running it

```
cmake -S atto2/resolve -B build -G Ninja -DLLVM_ROOT=<LLVM 23 release>
cmake --build build && ctest --test-dir build
build/resolve markers FILE -- CLANG_ARGS FILE          the markers of a file
python3 atto2/resolve/corpus.py build/resolve out.tsv ROOT --rules tuned,repaired,trusting,bare --shuffles 10 --runs 1,2,3,4,5,6,7 -- FILES.. -- CLANG_ARGS
python3 atto2/resolve/strict.py out.tsv                all tables for one or more results, also by kind of hole
python3 atto2/resolve/strict.py out.tsv bad trusting 3 every harmful answer of a variant in a run
```

`ctest`: 7 of 7 pass, 25 s. For strict text: `strict` (the examples of `STRICT_RULE.md` and the cases above, with every variant), `same_text` (the leak test) and `two_types` (text that two types fit).
Runs 6 and 7 are the forgotten markers on the holes of runs 4 and 5; they always use *bare*.
