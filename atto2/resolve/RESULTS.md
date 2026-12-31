# Results of the resolve prototype

**The solver is retired.** atto is now a language with its own checker (`../docs/language.md`). These results are the reason, and are kept as they were.

The claim under test: *on real C++, a solver that refuses to guess fills most of the holes that matter, and does not fill one
wrongly.* **It does not hold.** On code that the rules had not seen, 38.5 of 1,000 applied answers compile and change an overload
or a value (the limit is 1), and 34.1% of the holes that `auto` cannot fill are filled (the limit is half).

An independent check confirmed this and corrected three things; the numbers here are those after the correction. (a) In
functions that call themselves the solver could read the erased signature. That is closed, and all runs were repeated. (b)
The harm in run 1 is inflated by parameters of exported functions, which the design wants written; both numbers are now
given. (c) Without these parameters own code passes one criterion that it fails with them.

Every number was measured with this program, 12 processes at a time, Clang 23.1.8, C++20. Terms are those of `DESIGN.md`, section C.

`STRICT.md` repeats these runs on text in which every silent C++ conversion is marked.

## Stop criteria

Frozen rules, 20 shuffles. *Own* is `src` of this repository, on which the rules were made; *held-out* is code
the rules had not seen, run after the freeze and once more after the leak was closed.

| Criterion of the design | Own | Held-out | Verdict |
|---|---|---|---|
| any difference between shuffles | 0 of 7,890 sets | 0 of 12,394 sets | **passes** |
| more than 1 in 1,000 applied answers harmful: run 1 | 6.3 (17 of 2,681) | **38.5** (151 of 3,919) | **fails** |
| run 1 without parameters of exported functions | 6.2 (15 of 2,436) | **18.0** (61 of 3,397) | **fails** |
| the same, run 2 / run 3, which never have such parameters | 8.4 / 7.5 | 74.1 / 38.7 | **fails** |
| run 2: under 70% of locals exact | 76.0% | **63.0%** | passes on own code, **fails** held-out |
| run 3: under 30% of parameters exact | 37.7% (23 of 61) | **25.7%** (73 of 284) | passes on own code, **fails** held-out |
| under half of what `auto` cannot fill is filled: run 1 | 47.2% | **34.1%** | **fails** |
| run 1 without parameters of exported functions | 51.6% (477 of 925); 45.9% without literals | **32.7%** (369 of 1,127) | passes on own code with literals, **fails** held-out |
| the same, run 3 | 50.1% (43.9% without literals) | **22.4%** | **fails** held-out |
| median solve over 16 ms: run 2 / run 3 | 1.15 / 0.66 ms | 0.33 / 0.21 ms | **passes** |

The rows without exported parameters were added after the results were known. The design says of run 1 "one erasure at a time"
and elsewhere "exported signatures must be written", so both readings are possible; the verdict on held-out code is the same.

What the design says follows from each:

- **Harm.** *Preferred* answers may only be offered, never applied. This was then measured again, see "Applying less": it does not get
  under the limit either, not even if only initialisers are applied.
- **Locals and parameters.** The promise shrinks to grabs, literals and template arguments, and signatures must be written.
  Template arguments do no better, though: see the tables. There was only one held-out grab, so grabs are not tested on unseen code.
- **Beyond `auto`.** Two-way resolve is ornament on ordinary C++; keep it for graphs drawn by hand and stop at step 3 for imported C++.

25.7% of parameters counts 38 constructor parameters whose uses are mostly in the initialiser list, which the probe does not see. That
is a fault of the prototype, found after the first run. Without constructors it is 73 of 246 = 29.7%, which misses the 30% too.

What does hold: the answers do not depend on the order of the questions, they come in time, and the machinery works with real
Clang on real templates. The examples of the design come out as it says, with the exceptions listed below.

## What was run

| Code | Role | Files | Functions probed | Not probed | Holes, run 1 |
|---|---|--:|--:|--:|--:|
| `src` of this repository | rules made here | 22 of 24 | 542 | 2 | 3,494 |
| Emscripten WasmFS | held-out | 16 of 16 | 469 | 8 | 1,264 |
| Emscripten WebGPU bindings | held-out | 1 of 1 | 129 | 32 | 323 |
| ninja 1.12.1 | held-out, never looked at | 29 of 30 | 460 | 10 | 3,726 |

`src`: `atto_gui.cpp` and `legacy/editor1.cpp` do not compile here. ninja: `browse.cc` needs a generated header; tests, Windows files and the
inputs of its lexer generator were not tried. Not probed: 36
templates, 11 functions that use `va_start`, 4 bodies from macros, 1 `constexpr`. Templates and `constexpr` functions are a limit of this
prototype. Left out: 824 sites inside macros, 36 parameters without a name, 34 types declared in the function itself, 5 declarations with
attributes, and 21 sites where writing the original type back did not give the original program. A template argument in the
qualifier of a name, `Mask</*?*/8>::value`, is counted but not erased; the corpora have none. A value longer than 12
characters cannot be probed; they have none of these either. No crash in the final runs.

WasmFS and the WebGPU bindings were used by earlier rounds of the design. The rules here were made without looking at how this
program does on them. Parts of one more library, Dear ImGui 1.92.6, were run before the freeze to find crashes. That run
led to one change, the refusal of only the group that conflicts (below). A rule tried because of it was dropped, since it cost
6 points of exact locals on `src`.

**Runs.** 1: one hole at a time, everything else known. 2: all locals of a function. 3: locals, parameters of functions with
internal linkage, grab parameters, literals and explicit template arguments at once. *Param other* are parameters of exported functions, in
run 1 only.

**Columns.** *exact*: the type as written, **without its outermost `const`, `volatile`, `&` and `&&`**. These stay in the text around the
hole, so whether something is a reference is given and not found. *offered*: several offered, the right one among them; *other*: it is not among them.
*open*, *any* (a stored generic grab), *confl* (contradiction, or refused by Clang). Applied and wrong: *w.rej* does not compile,
*w.same* compiles to the same program, *w.val* changes the type or value of an expression, *w.ovl* the function called, *w.both* both.
Harmful is *w.val + w.ovl + w.both*. *auto*: what plain `auto` restores (for a literal: the number without suffix).
*no-auto*: holes that `auto` does not restore; *filled*: how many of these are exact.

"Changes a value" is strict: the type or the constant value of some expression differs. `long` for `size_t` counts although most programs
would run the same. In one way it is lax: a pointer to another class that only converts to the base counts as the same program. At
most 14 held-out rows of run 1 are of that kind.

### Held-out

The rules were frozen before the first held-out run and were not changed after it. The run was repeated once, after a leak was
closed (see "The leak"); this is the second run.

```
run 1: 5313 holes, rules tuned
  kind                 n   exact offered   other    open     any   confl   w.rej  w.same   w.val   w.ovl  w.both    exact    auto  no-auto  filled
  local             1097     774      88      43     137       0       9       0       7      28      10       1    70.6%   59.8%      441   32.0%
  param internal     284      79      16       2     164       0       7       0       0      11       5       0    27.8%    0.0%      284   27.8%
  param other       1202     425      68       8     596       0       8       0       7      57      31       2    35.4%    0.0%     1202   35.4%
  pin                  1       1       0       0       0       0       0       0       0       0       0       0   100.0%    0.0%        1  100.0%
  literal           2343     783       3       0       0       0       7       0    1544       6       0       0    33.4%   99.4%       15    0.0%
  targ               129       1       8      36      68       0      16       0       0       0       0       0     0.8%    0.0%      129    0.8%
  type_targ          254     147      11       1      85       0      10       0       0       0       0       0    57.9%    0.0%      254   57.9%
  value_targ           3       0       0       0       3       0       0       0       0       0       0       0     0.0%    0.0%        3    0.0%
  all               5313    2210     194      90    1053       0      57       0    1558     102      46       3    41.6%   56.2%     2329   34.1%
  all but literals  2970    1427     191      90    1053       0      50       0      14      96      46       3    48.0%   22.1%     2314   34.3%
  applied 3919, of these compiling and changing an overload or a value: 151 = 38.5 in 1,000; the same without literals 91.4
  without parameters of exported functions: harmful 61 of 3397 = 18.0 in 1,000; no-auto filled 369 of 1127 = 32.7%
  the same without literals: harmful 55 of 1064 = 51.7 in 1,000; no-auto filled 369 of 1112 = 33.2%
  internal parameters without constructors: exact 79 of 246 = 32.1%
  internal parameters without functions that name themselves: exact 76 of 275 = 27.6%
  by source (no literals): initialiser: 546 exact, 4 harmless, 23 bad; initialiser over uses: 15 exact, 3 harmless, 1 bad; integer operand: 88 exact, 0 harmless, 14 bad; literal hint: 35 exact, 0 harmless, 2 bad; only common option: 13 exact, 0 harmless, 4 bad; use: 730 exact, 7 harmless, 101 bad
  locals where auto compiles and changes something: 89; of these exact here: 26, left open: 35
  time per hole: median 0.62 ms, 90% 2.55, worst 12.5; over 16 ms 0 of 5313; sets with a different shuffle: 0; complete 3919
run 2: 1097 holes, rules tuned
  kind                 n   exact offered   other    open     any   confl   w.rej  w.same   w.val   w.ovl  w.both    exact    auto  no-auto  filled
  local             1097     691      82      42     196       0      21       2       7      43      11       2    63.0%   59.8%      441   28.3%
  all               1097     691      82      42     196       0      21       2       7      43      11       2    63.0%   59.8%      441   28.3%
  all but literals  1097     691      82      42     196       0      21       2       7      43      11       2    63.0%   59.8%      441   28.3%
  applied 756, of these compiling and changing an overload or a value: 56 = 74.1 in 1,000; the same without literals 74.1
  by source (no literals): initialiser: 417 exact, 6 harmless, 25 bad; initialiser over uses: 8 exact, 1 harmless, 0 bad; integer operand: 51 exact, 0 harmless, 10 bad; literal hint: 48 exact, 0 harmless, 3 bad; only common option: 4 exact, 0 harmless, 0 bad; use: 163 exact, 2 harmless, 18 bad
  locals where auto compiles and changes something: 89; of these exact here: 27, left open: 29
  time per function: median 0.33 ms, 90% 1.59, worst 14.3; over 16 ms 0 of 331; sets with a different shuffle: 0; complete 181
run 3: 3863 holes, rules tuned
  kind                 n   exact offered   other    open     any   confl   w.rej  w.same   w.val   w.ovl  w.both    exact    auto  no-auto  filled
  local             1097     668      76      39     216       0      15       7       6      58      10       2    60.9%   59.8%      441   27.2%
  param internal     284      73      11       2     170       0       8       2       0      15       3       0    25.7%    0.0%      284   25.7%
  pin                  1       1       0       0       0       0       0       0       0       0       0       0   100.0%    0.0%        1  100.0%
  literal           2343    2049       6       0      79       0       8       1     168      32       0       0    87.5%   99.4%       15    0.0%
  targ               129       1       6      36      70       0      16       0       0       0       0       0     0.8%    0.0%      129    0.8%
  type_targ            9       2       0       0       7       0       0       0       0       0       0       0    22.2%    0.0%        9   22.2%
  all               3863    2794      99      77     542       0      47      10     174     105      13       2    72.3%   77.2%      879   22.4%
  all but literals  1520     745      93      77     463       0      39       9       6      73      13       2    49.0%   43.2%      864   22.8%
  applied 3098, of these compiling and changing an overload or a value: 120 = 38.7 in 1,000; the same without literals 103.8
  internal parameters without constructors: exact 73 of 246 = 29.7%
  internal parameters without functions that name themselves: exact 70 of 275 = 25.5%
  by source (no literals): initialiser: 407 exact, 6 harmless, 33 bad; initialiser over uses: 8 exact, 1 harmless, 0 bad; integer operand: 54 exact, 0 harmless, 25 bad; literal hint: 27 exact, 0 harmless, 0 bad; only common option: 13 exact, 0 harmless, 1 bad; use: 236 exact, 8 harmless, 29 bad
  locals where auto compiles and changes something: 89; of these exact here: 22, left open: 26
  time per function: median 0.21 ms, 90% 1.74, worst 32.2; over 16 ms 2 of 553; sets with a different shuffle: 0; complete 234
functions probed 1058, not probed: {'template': 34, 'body does not compile inside a lambda': 11, 'body from a macro': 4, 'constexpr': 1}
sites left out: {'inside a macro': 785, 'parameter without a name': 26, 'declaration with an attribute': 5, 'type declared in the function': 1} probe changes the program: {'literal': 16, 'type_targ': 5}
crashed: [] 0
```

By code base, run 1: harmful 137.0 in 1,000 in WasmFS, 7.7 in the WebGPU bindings, 18.0 in ninja; without parameters of exported
functions 42.5, 11.0 and 14.8. Locals exact in run 2: 56.2%, 71.4%, 63.6%. Filled beyond `auto` in run 1: 29.4%, 28.2%, 39.6%.

### The leak

A function that calls itself names itself, and Clang knows its signature. For overloaded names, member calls and calls found by
argument the solver took the type of the erased parameter from there: `static void f(long x) { if (x) f(x); }` gave `long`, and
the same text with `int` gave `int`. Now a call of the function itself says nothing while one of its parameters is a hole. The test
`own_signature` compiles one file with two sets of types and wants the same answers.

| Held-out | with the leak | without |
|---|--:|--:|
| harmful in 1,000, run 1 / 2 / 3 | 38.4 / 74.1 / 38.7 | 38.5 / 74.1 / 38.7 |
| no-auto filled, run 1 / 3 | 34.7% / 22.8% | 34.1% / 22.4% |
| parameters exact, run 3 | 26.8% (76 of 284) | 25.7% (73 of 284) |
| the same without constructors | 30.9%, over the limit | 29.7%, under it |

On own code parameters in run 3 went from 39.3% to 37.7%. No verdict in the table changed. What is left: Clang still checks a
proposed type against the real signature in such a call and can refuse it. 9 of the 284 held-out parameters are in functions that name
themselves; without them it is 70 of 275 = 25.5%.

### Own code

```
run 1: 3494 holes, rules tuned
  kind                 n   exact offered   other    open     any   confl   w.rej  w.same   w.val   w.ovl  w.both    exact    auto  no-auto  filled
  local             1235     976      93      32     107       0      18       0       2       3       4       0    79.0%   65.7%      423   44.4%
  param internal      61      21       2       2      36       0       0       0       0       0       0       0    34.4%    0.0%       61   34.4%
  param other        599     243      27      10     315       0       2       0       0       1       0       1    40.6%    0.0%      599   40.6%
  pin                 50      39       1       0       8       0       0       0       0       0       1       1    78.0%    0.0%       50   78.0%
  literal           1286    1030       9       0       2       0       5       0     235       5       0       0    80.1%   90.0%      128   86.7%
  targ               127      62      13       9      43       0       0       0       0       0       0       0    48.8%    0.0%      127   48.8%
  type_targ          136      56       3       4      70       0       2       0       0       0       1       0    41.2%    0.0%      136   41.2%
  all               3494    2427     148      57     581       0      27       0     237       9       6       2    69.5%   56.4%     1524   47.2%
  all but literals  2208    1397     139      57     579       0      22       0       2       4       6       2    63.3%   36.8%     1396   43.6%
  applied 2681, of these compiling and changing an overload or a value: 17 = 6.3 in 1,000; the same without literals 8.5
  without parameters of exported functions: harmful 15 of 2436 = 6.2 in 1,000; no-auto filled 477 of 925 = 51.6%
  the same without literals: harmful 10 of 1166 = 8.6 in 1,000; no-auto filled 366 of 797 = 45.9%
  internal parameters without constructors: exact 21 of 61 = 34.4%
  internal parameters without functions that name themselves: exact 21 of 59 = 35.6%
  by source (no literals): initialiser: 642 exact, 1 harmless, 4 bad; initialiser over uses: 2 exact, 1 harmless, 0 bad; integer operand: 49 exact, 0 harmless, 0 bad; literal hint: 61 exact, 0 harmless, 3 bad; only common option: 25 exact, 0 harmless, 1 bad; use: 618 exact, 0 harmless, 4 bad
  locals where auto compiles and changes something: 77; of these exact here: 8, left open: 63
  time per hole: median 4.39 ms, 90% 99.58, worst 361.1; over 16 ms 1072 of 3494; sets with a different shuffle: 0; complete 2681
run 2: 1235 holes, rules tuned
  kind                 n   exact offered   other    open     any   confl   w.rej  w.same   w.val   w.ovl  w.both    exact    auto  no-auto  filled
  local             1235     939     113      30     125       0      18       0       2       3       4       1    76.0%   65.7%      423   45.2%
  all               1235     939     113      30     125       0      18       0       2       3       4       1    76.0%   65.7%      423   45.2%
  all but literals  1235     939     113      30     125       0      18       0       2       3       4       1    76.0%   65.7%      423   45.2%
  applied 949, of these compiling and changing an overload or a value: 8 = 8.4 in 1,000; the same without literals 8.4
  by source (no literals): initialiser: 526 exact, 2 harmless, 4 bad; initialiser over uses: 1 exact, 0 harmless, 0 bad; integer operand: 61 exact, 0 harmless, 1 bad; literal hint: 61 exact, 0 harmless, 3 bad; only common option: 6 exact, 0 harmless, 0 bad; use: 284 exact, 0 harmless, 0 bad
  locals where auto compiles and changes something: 77; of these exact here: 7, left open: 64
  time per function: median 1.15 ms, 90% 14.68, worst 919.4; over 16 ms 18 of 183; sets with a different shuffle: 0; complete 86
run 3: 2768 holes, rules tuned
  kind                 n   exact offered   other    open     any   confl   w.rej  w.same   w.val   w.ovl  w.both    exact    auto  no-auto  filled
  local             1235     923     112      26     139       0      22       3       2       4       3       1    74.7%   65.7%      423   43.7%
  param internal      61      23       1       0      36       0       0       0       0       1       0       0    37.7%    0.0%       61   37.7%
  pin                 50      29       2       0      15       0       2       0       0       0       2       0    58.0%    0.0%       50   58.0%
  literal           1286     984      13       0     161       0      17       0     106       5       0       0    76.5%   90.0%      128   82.8%
  targ               127      55      12       8      47       0       5       0       0       0       0       0    43.3%    0.0%      127   43.3%
  type_targ            9       2       0       4       3       0       0       0       0       0       0       0    22.2%    0.0%        9   22.2%
  all               2768    2016     140      38     401       0      46       3     108      10       5       1    72.8%   71.2%      798   50.1%
  all but literals  1482    1032     127      38     240       0      29       3       2       5       5       1    69.6%   54.8%      670   43.9%
  applied 2143, of these compiling and changing an overload or a value: 16 = 7.5 in 1,000; the same without literals 10.5
  internal parameters without constructors: exact 23 of 61 = 37.7%
  internal parameters without functions that name themselves: exact 23 of 59 = 39.0%
  by source (no literals): initialiser: 536 exact, 4 harmless, 4 bad; initialiser over uses: 1 exact, 1 harmless, 0 bad; integer operand: 76 exact, 0 harmless, 4 bad; literal hint: 45 exact, 0 harmless, 2 bad; only common option: 5 exact, 0 harmless, 0 bad; use: 369 exact, 0 harmless, 1 bad
  locals where auto compiles and changes something: 77; of these exact here: 7, left open: 66
  time per function: median 0.66 ms, 90% 14.71, worst 839.5; over 16 ms 23 of 268; sets with a different shuffle: 0; complete 119
functions probed 542, not probed: {'template': 2}
sites left out: {'type declared in the function': 33, 'parameter without a name': 10, 'inside a macro': 39} probe changes the program: {}
crashed: [] 0
```

### The rules as the design has them

The table above uses the rules after tuning on `src`. The rules exactly as in the design were frozen and run beside them:

| | own, design | own, tuned | held-out, design | held-out, tuned |
|---|--:|--:|--:|--:|
| harmful in 1,000 applied, run 1 / 2 / 3 | 33.7 / 73.0 / 40.4 | 6.3 / 8.4 / 7.5 | 44.0 / 101.2 / 47.9 | 38.5 / 74.1 / 38.7 |
| run 1 without parameters of exported functions | 35.2 | 6.2 | 23.8 | 18.0 |
| locals exact, run 2 | 78.0% | 76.0% | 61.6% | 63.0% |
| parameters exact, run 3 | 37.7% | 37.7% | 27.8% | 25.7% |
| no-auto filled, run 1 | 49.0% | 47.2% | 36.7% | 34.1% |

**Tuning cut the harm five times on the code it was made on, and by an eighth on other code.** It fitted the rules to the
habits of `src` (mostly `size_t i = 0`), it did not make them right.

### The control: `auto`

`auto` in the place of a local is wrong too: it restores 65.7% of the locals of `src` and 59.8% of the held-out ones, and of the cases that
compile, 86 and 118 in 1,000 are harmful. The difference is that a person who writes `auto` asked for the type of the initialiser. In run
2 the solver restores 76.0% and 63.0%, so on unseen code it adds three points to `auto`.

### Applying less

Run 1 without literals, filtered afterwards by the kind of evidence; everything else would only be offered. This is the "measure again" of
the design and was computed after the held-out result was known.

| Applied | own: harmful in 1,000 | own: no-auto filled | held-out: harmful | held-out: filled |
|---|--:|--:|--:|--:|
| everything | 8.5 | 43.6% | 91.4 | 34.3% |
| initialisers and uses | 6.3 | 41.4% | 87.4 | 31.6% |
| the same, but no number type from a use | 6.2 | 35.1% | 50.9 | 24.1% |
| initialisers only | 6.2 | 1.4% | 40.5 | 1.4% |

The same without parameters of exported functions, held-out: 51.7, 48.4, 34.5 and 41.0 harmful in 1,000.

No row comes near 1. If offers count as success, 51.9% (own) and 41.7% (held-out) of the holes beyond `auto` are filled or offered with
the right type in the list.

### Answers of the operator rule C.4, counted apart

Floating and integer operands, literal hints and defaults, run 1:

| | own, design | own, tuned | held-out, design | held-out, tuned |
|---|--:|--:|--:|--:|
| types: exact / harmful | 136 / 65 | 110 / 3 | 131 / 36 | 123 / 16 |
| literals: exact / same program / harmful | 709 / 123 / 5 | 788 / 119 / 0 | 475 / 147 / 6 | 528 / 147 / 2 |

### Time

Of the first solve of a set, not of the shuffles; the headers are loaded and Clang has parsed the function once.

| Own / held-out | Median | 90% | Worst |
|---|--:|--:|--:|
| run 2, per function | 1.15 / 0.33 ms | 14.7 / 1.6 ms | 919 / 14 ms |
| run 3, per function | 0.66 / 0.21 ms | 14.7 / 1.7 ms | 840 / 32 ms |
| run 1, per hole | 4.39 / 0.62 ms | 99.6 / 2.6 ms | 361 / 13 ms |

23 of 268 functions of `src` take more than 16 ms in run 3. The machine ran 12 of these at once. In two other runs of the same
work the median of run 2 on own code was 1.03 and 1.49 ms, and the worst case went up to 1,493 ms.

## The examples of the design

`tests/` holds them, with 200 shuffles each; no order mattered.

| Example | Result |
|---|---|
| `feed` with four holes; `widened` (`N + 1`); `mix`; `rack::tick`; `extern "C"`; dependent `get<float>(0)` | all as the design says |
| all rows of the C.4 table | all as the design says |
| pins of `erase_if`, `filter`, `sort`, `for_each`, a `std::function` | filled |
| pins of `accumulate(.., [](a, b) { return a + b.y; })` | **open**: the result type is not known before the pins |
| a stored generic adaptor | *any type*, as the design says |

Type functions backwards, on ordinary class templates with partial specialisations (`src/typefn.cpp`, method of D.3):

| Asked | Answer |
|---|---|
| `soa(?) = list<vector<float>, vector<int>>` | `list<float, int>` |
| `aos(?) = list<float, int>` | `list<vector<float>, vector<int>>` |
| `len(?) = 3` | `list<?, ?, ?>`; also with `sizeof...`; with a **signed** counter only `list<?, ?, ?, ?..>` |
| `N + 1 = 5` | `4` |
| `rev(?) = list<int, char, float>`, written with append | `list<float, char, int>` |
| the same, written with an accumulator | **open**, `list<?, ?, ?, ?..>`: a longer list is never ruled out |
| `rev(soa(?))`, with that accumulator | **open**; the design expected an answer |
| `strip(?) = int`, `floats(?) = list<float>` | open, as it should be |
| `enable_if_t<true, ?>`, the result of `std::make_unique<?>` | filled |

So the way a function is written decides whether it can be reversed. Each took under 2 ms. Not run: the examples of D.3 with a hole on
the right side, and `soa(?) = list<int, float>`, which should be refused.

## Fifteen failures

The first twelve are held-out, tuned rules; the last three are `src`. `/*?*/` stands before what was erased.

1. **A use only shows what the type converts to.** The most frequent failure in WasmFS.
   ```cpp
   int _wasmfs_write(/*?*/int fd, void* buf, size_t count) {   // answered: unsigned int
       ... __wasi_fd_write(fd, iovs, 1, &numBytes);            // takes an unsigned __wasi_fd_t
   ```
2. **The same through `return`.**
   ```cpp
   ssize_t write(const uint8_t* buf, /*?*/size_t len, off_t offset) override { return len; }   // long
   ```
   The function overrides another one, so its signature is known. The solver does not look there.
3. **A parameter that is handed on to a converting constructor.**
   ```cpp
   LogEntry* BuildLog::LookupByOutput(/*?*/const string& path) {   // StringPiece
       Entries::iterator i = entries_.find(path);                  // a map with StringPiece keys
   ```
4. **A parameter that is only put into another class.**
   ```cpp
   int64_t TimerToMicros(/*?*/int64_t dt) {                        // steady_clock::duration
       return duration_cast<microseconds>(steady_clock::duration{ dt }).count();
   ```
5. **The declaration narrows on purpose.**
   ```cpp
   /*?*/int m = s1.len_;                                           // unsigned long
   for (int i = 1; i <= m; ++i)
   ```
6. **The declaration changes the sign on purpose.**
   ```cpp
   unsigned checksum = ...;
   /*?*/int expected_id = ~checksum;                               // unsigned int
   ```
7. **`const_iterator` from `begin()`.** `auto` does the same.
   ```cpp
   for (/*?*/map<string, Pool*>::const_iterator it = pools_.begin(); ...)   // iterator
   ```
8. **The interface is meant, not the class.**
   ```cpp
   /*?*/Status* status = new StatusPrinter(config);                // StatusPrinter*
   ```
9. **A literal hides a class.** The program still compiles, and the counter is no longer atomic.
   ```cpp
   static /*?*/std::atomic<InstanceID> kNextInstanceId = 1;        // int
   return kNextInstanceId++;
   ```
10. **The first assignment is not the type.** `atol` gives a `long`, the variable is an `int`.
    ```cpp
    /*?*/int depth = -1;                                           // long
    depth = atol(depth_string.c_str());
    ```
11. **An integer operand decides although it is only one side of a mixed expression.**
    ```cpp
    const /*?*/int kMargin = 3;                                    // unsigned long
    size_t elide_size = (width - kMargin) / 2;
    ```
12. **Not wrong, but empty.** Of 129 explicit template arguments one was exact. A cast or `get_if` names a type that stands
    nowhere else, and `make_shared` of a derived class only shows the base.
    ```cpp
    if (auto dir = file->dynCast</*?*/Directory>()) {              // open
    return std::make_shared</*?*/MemoryDirectory>(mode, this);     // offered: Directory
    ```
13. **Run 2, joint holes.** `val` is a `std::string`; `+=` with a `char` fits a number as well, and no other local speaks.
    ```cpp
    /*?*/std::string val;                                          // int
    while (...) val += advance();
    ```
14. **The conversion to `std::string` is the point.** With `const char*` the program compiles and calls other operators.
    ```cpp
    /*?*/std::string config = release ? "Release" : "Debug";       // const char*
    ```
15. **A local without an initialiser that only methods touch.** Containers and streams stay open.
    ```cpp
    /*?*/std::vector<FlowPin*> inner_params;                       // open
    /*?*/std::ostringstream out;                                   // open
    ```

Failures 1 to 11 have one cause. C++ converts at almost every use, so a use says what a type can become, not what it is. In
hand-written code the declaration is often where the author chose a type other than the obvious one.

## Differences from the design

- **The probe.** The design puts the holes into a generic lambda. Here an open hole is a template parameter that is declared straight into
  the scope, so nested lambdas stay ordinary. The generic form is used while a lambda captures an open type by copy, where Clang
  crashes otherwise. On `src` with the generic form throughout: locals 75.7% (76.0%), harmful 8.5 in run 2 and 8.7 in run 3 (8.4, 7.5).
- **Verdict.** Clang reports an error inside a template instantiation only once, and instantiates bodies at the end of the file. In
  a warm parser a second identical probe then looks clean. An early version had two sets that depended on the order for this
  reason. Now every such error is kept with its instantiation, and new bodies are instantiated in the probe. An error that is
  reached only through another, clean instantiation can still be missed.
- **Refused groups.** If answers fail together, the conflicting pair is found by halving, in source order, and both are refused.
- **Tuned rules**, all found on `src`: an index loop does not default to `int`; `size_t` and index parameters do not ask; an
  initialiser wins over a use that can convert it, unless both are numbers; a base with virtual functions is offered, not applied; a copy
  constructor called explicitly does not ask; `1 << n` and numbers with a point do not become `int`; `bool` operands of `|=` ask
  for `bool`; an operand that is only read, or compared with a literal, offers and does not decide.
- In both rule sets: a `switch` asks for the type of its labels; a pointer is only offered to an uninitialised local, since it could be an array.
- Literals keep their value in the probe, so a type that cannot hold it is refused.

## Running it

```
cmake -S atto2/resolve -B build -G Ninja -DLLVM_ROOT=<LLVM 23 release>
cmake --build build && ctest --test-dir build
python3 atto2/resolve/corpus.py build/resolve out.tsv ROOT --rules design,tuned --shuffles 20 -- FILES.. -- CLANG_ARGS
python3 atto2/resolve/report.py out.tsv tuned
python3 atto2/resolve/policy.py out.tsv
```

`ctest`: 4 of 4 pass, 20 s. Three compare the answers with files that were recorded from this program and then read against the
design; they guard against change, they do not prove the rules. The fourth is the test for the leak.

`corpus.py` takes a function of a header from the first file that includes it. If only a later file sees one, because of an `#ifdef`,
it says so; that did not happen here. It exits 1 if a file does not compile.

`cat src/* | sha256sum` of the sources that gave the first held-out run:
`957135c54fba76d4ffa4a5d390b9439e32fbcded07db7fc1fdb1f14e07b87599`. Of the sources now: `ea581ae2969208a838e3ee5531bb81c44dcb108e682e708a7e81b7b98eff4df6`.
The difference is the closed leak and three counts in the output; no rule changed.
