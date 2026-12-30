# atto 2: a design

Status: design note, third version. The first version was attacked with counterexamples, and 18 points broke; the second
answered each with a changed rule or a stated limit (table in section K). Then the two riskiest parts were built and
measured. **The mapper between C++ and atto holds. The two-way resolve, as it was designed for ordinary C++, does not**: it
missed four of its six stop criteria on code it had not seen. A second version, in which every silent conversion has a visible
marker, was then measured: it is safe while all markers are there, and fills no more. What follows is in "What was built, and what
it decided", and the plan in H.2 is changed. The kernel format is defined exactly in `kernel.md`.

How to read the evidence:

- **[once]** = run once with a throwaway prototype, which was not kept.
- **[built]** = measured with the programs in `atto2/mapper` and `atto2/resolve`; numbers and method in their `RESULTS.md`, for strict conversions in `resolve/STRICT.md`.
- **[T3]** = test 3 in section J. These tests are to live in `atto2/`: the kernel ones with the mapper, the others with
  the resolver.
- **No mark = a decision or an inference, not a result.**

## Summary (one page)

**What it is.** One line of atto is one C++ declaration or statement: a kind word, then C++ text. Nesting is
indentation. The graph is computed from that text: a line is a node, a name used in a line is a wire, the order of lines
is the bang chain.

**Two layers, one file.**

- The *kernel* is C++20 in line form. It maps to C++ and back, token for token.
- The *surface* adds what makes atto atto: holes, wires, grabs, forms and compile-time code. Every spelling of it starts
  with `$` or has its own kind word. It always reduces to kernel lines, so C++ is the only definition of what a program
  means.

**The two-way resolve.** `$_` means "work this out": a type, a value or a template argument. Our solver finds answers in
both directions, through wires, calls, templates, constants and type functions. **It offers them; a person accepts.** The
version that filled them in by itself was measured and is wrong too often. A pinned Clang answers every question about
C++ itself and checks the finished program.

**No silent conversions, as in atto today.** Where C++ converts by itself, atto shows a marker, `$to(e)`; the generated C++ does not have it. In
imported code a tool finds every such place. In a graph drawn by hand a missing marker is an error as soon as both types are known (C.10).

```
let $_ sum = $(0)          // sum += r.s asks for float: float sum = 0.0f;
big = grow<$_, $_>({})     // ring<float, 5> wanted, ring<T, N + 1> returned: grow<float, 4>({})
```

**What was tested**

| Claim | Result |
|---|---|
| C++ to kernel to C++ keeps every token, and the reverse keeps the lines | **holds** on 2,620 (tokens) and 2,619 (lines) of 2,620 files that Clang accepts, from 19 code bases; the one failure checks its own line number [built] |
| Little stays closed to the graph | **holds on average, not everywhere**: 0.96% of 4,163,573 tokens are opaque. By code base 0.00% to 2.57%, and up to 4% in single libraries that are full of `#if` and macros [built] |
| A solver that never guesses does not depend on order and is fast | **holds** on real C++: 0 differences in 20,284 sets of holes with 20 shuffles each; median under 2 ms per function. On more code the published rules differed in 27 of 43,985 sets; the fault is known and not repaired. The rules for strict text differed in none [built] |
| It fills most of the holes that matter, and none wrongly | **refuted** on unseen C++: 38.5 of 1,000 applied answers compile and change an overload, or the type or value of an expression (limit 1), and 34.1% of the holes that `auto` cannot fill are filled (limit half) [built] |
| With every silent conversion marked, a use says its type exactly | **refuted as stated**: `x == 3` has the same strict text for an `int` and a `std::optional<int>` [built] |
| Read carefully, strict text makes filling safe | **on complete text, as far as seen**: 0 harmful of 2,119 answers on code that was new to the rules, and 0 on 12 other code bases. With one marker in ten forgotten the limit is missed again [built] |
| It also fills most of the holes that matter | **refuted**: 36 to 60% of what `auto` cannot fill on code from outside, no more than without markers; four of five groups are under half [built] |
| Type functions run backwards | works on real templates in 7 of 9 forms tried; the way a function is written decides [built] |
| An edit of the C++ can be carried back | toy only: always correct in 30,784 edits, but 19% of the surface lines turned into kernel lines [once] |

**What was not tested**, in order of danger: that people prefer this view to text; that offers are worth having in a graph
drawn by hand; that `put` keeps enough of the surface to be useful; that agents write atto well.

**What it costs.** A pinned LLVM on the server (122 MB in a first try). No fresh types in the browser while the server
is away. A notation that looks like C++. Literals mean what C++ says: `1/2` is `0`, not 0.5 as in atto today. The white
space of imported C++ is lost.

**What a person has from the first usable version**, which needs no solver: pull a wire into empty space, grab nodes
into a callable, pull an expression out as its own node, move bangs, leave pins open while the rest runs. Section F.3
lists them. If they are not what a person reaches for, the plan stops there.

**What changes for halugraph.** `.atto` becomes a third kind of tracked file with its own tab and canvas. Concept graphs
link to atto functions, and their written types appear on the concept node's ports. Generated C++ is never tracked.

---

## What was built, and what it decided

### The mapper: the plan holds

`atto2/mapper` is the importer and generator of `kernel.md`. An independent check reproduced its numbers and found no leak
of the original into the output. It also found three short, ordinary forms of C++ that stopped the import of a whole file:
a comment before the `;` of a statement under a head without braces, an enum whose keyword comes from a macro, and a
lambda with statements in an alias. All three are repaired and are now tests. A new test puts comments at random
places; it found three rarer faults of the same kind, two of them only in runs of 20,000, and then none in 60,000.

- **Proved, as far as running shows it:** L1 and L2 on the corpora, L9 with the share published, and that only one source
  file needs LLVM headers. In a sample of 262 comparisons generated C++ gave the same object code, except
  for line and column numbers.
- **Refuted:** "L1 and L2 hold for every file Clang accepts". They hold for every file tried but one, now that the forms
  that were found are repaired. Two of four rounds of new code and the check each found one that the importer refused; the
  last run on new code, 1,369 headers of LLVM, found none. More are likely. The tool then says so and writes nothing.
- **Also refuted:** that 2% is a safe limit for the opaque share. It is met on average and missed by single libraries.

### The resolve: four of six criteria failed

`atto2/resolve` takes types, literals and template arguments out of real C++ and asks the solver for them; the original is
the answer key. The rules were made on this repository's code, frozen, and then run on three code bases. The limits were
written down before.

| Stop criterion | Own code | Unseen code | Verdict | The design said, and now does |
|---|---|---|---|---|
| any difference between shuffles | 0 of 7,890 | 0 of 12,394 | passes | the algorithm stays |
| more than 1 in 1,000 applied answers harmful | 6.3 | **38.5** | **fired** | *preferred* answers are offered, never applied. Measured again with fewer kinds of answers, the best is 40.5 without literals, or 34.5 if parameters of exported functions are left out too, so that does not help: **no answer is applied without a person** |
| run 2: under 70% of locals exact | 76.0% | **63.0%** | **fired** | the promise shrinks to grabs, literals and template arguments. See below: these are not proved either |
| run 3: under 30% of parameters exact | 37.7% | **25.7%** | **fired** | signatures are written, on every function and not only on exported ones |
| under half of what `auto` cannot fill is filled, run 1 | 47.2% | **34.1%** | **fired** | two-way resolve is ornament on ordinary code. It stays for graphs drawn by hand; imported C++ stops at step 3 |
| the same, run 3 | 50.1% | **22.4%** | **fired** | the same |
| median solve over 16 ms | under 2 ms | under 1 ms | passes | types can arrive while a person types |

- **The headline is partly unfair, and stays over the limit without that part.** Run 1 also erases parameters of exported
  functions, which C.4 and C.5 always wanted written. Without them 18.0 in 1,000 are harmful on unseen code, and 32.7% of the
  holes beyond `auto` are filled. Own code then passes the half (51.6%); unseen code does not.
- **What the promise shrinks to is weak too.** On unseen code 1 of 129 explicit template arguments of functions was
  exact, a plain number already restores 99.4% of the literals, and there was a single grab. On own code 58 to 78% of the
  pins were exact. So for grabs there is a hint and no proof.
- **Why.** C++ converts at almost every use. A use shows what a type can become, not what it is, and a declaration is
  often written *because* its type is not the obvious one. Better rules did not change this: tuning cut the harm by five on
  the code it was made on and by an eighth on other code.
- **What was not refuted:** in a graph drawn by hand there is no hidden original, only a person who sees an offer and
  takes it or not. Nothing here measures how useful that is.

### Strict conversions: safe if complete, not more complete

The question was whether atto can keep its rule of no silent conversions and add markers only to imported code. **It can.** The rule is in `strict.md`,
the measurement in `resolve/STRICT.md`. Markers were also hoped to rescue the resolve. That is a different question, and the answer is no.

An independent check broke the first reading, "a use without a marker says its type exactly". An operator can belong to a class, `T*` becomes `const T*`
without a marker, and an array becomes a pointer. In these places the solver now only offers a type. It was then frozen and run on 16 code bases, four
of them new to it.

| Limit | Old rules, five outside groups | Strict text, the same | Strict text, the new group alone |
|---|--:|--:|--:|
| harmful in 1,000 applied: at most 1 | 10 to 71, missed | **0**, met | 0 of 4,054 in three runs: met, but too few to prove 1 in 1,000 |
| locals exact: at least 70% | 64 to 84% | 63 to 79%: met on four of five | 71.3%, met |
| parameters exact: at least 30% | 27 to 39% | 20 to 35%: met on one of five | 21.2%, **missed** |
| beyond `auto`, one hole at a time: at least half | 37 to 62% | 36 to 60%: met on one of five | 41.7%, **missed** |
| beyond `auto`, all holes at once: at least half | 23 to 69% | 23 to 66%: met on one of five | 40.9%, **missed** |
| no difference between orders | 2 to 8 sets in each group, missed | 0, met | 0, met |
| median under 16 ms | met | met | met |

*Old rules* are the published ones with one fault repaired (*repaired* in `STRICT.md`), so that strict text gets no credit for the repair.

**For imported code**

- **It gives** a visible mark wherever C++ converts, also where a value can be lost. All types are written there, so nothing has to be solved.
- **It costs** 10.2 markers per 1,000 tokens in this repository's `src`, 24.8 in WasmFS, 3.7 in the WebGPU bindings and 39.4 in ninja (13.7 without its
  generated lexers). 10 to 29% of the statements have one, and up to 1.9% become hard to read.
- Written to the file, markers would make other lines change with a type, and one text could need different markers for desktop and web. Only
  shown, they do neither.

**For graphs drawn by hand**

- **A forgotten marker between two known types was always found**, in 2,888 of 2,888 trials.
- **Offers get better, not more**: the solver can tell "the text says so" from "this would fit". The right type is filled in or in the list for 72 to 89% of the
  locals, about as often as without markers.
- **It does not make filling safe.** Beside an open type, 3.7% of the forgotten markers in outside code (102 of 2,730) silently give a wrong type that changes the
  program. With one marker in ten forgotten, up to 4.7 of 1,000 answers are harmful. A person who does not know the type yet cannot know that a
  marker is missing.
- **These are not real drawings**, but imported functions with their types removed. A tool that knew the types had put the markers there. Without
  that knowledge the answers are those of the old rules.

### What changes

1. **A hole is a question with a list of answers, not a value that fills itself.** Accepting an answer writes the type into the
   text. A line with an open hole is not built, as before.
2. **Imported C++ gets no holes and no *relax*.** It has types already, and Clang shows them.
3. **The first usable version does not change**, because it never needed the solver (F.3). It matters more now: the
   gestures carry what makes this atto.
4. **The lock file and the pin loop of `put` lose their reason.** Both exist for types that are solved but not written, and
   accepted answers are written. This is an inference from point 1, not something that was tried.
5. **atto keeps its rule of no silent conversions**, with `$to(e)` where C++ converts (C.10). It is a help for reading and a check, and it makes offers better.
   It does not bring back filling without asking.
6. Sections A.2, A.5, C and E.3 below describe the design that was measured. Where they say that an answer is
   *applied*, read *offered*.

---

## A. What 1:1 means

### A.1 Laws

`imp`: C++ to kernel. `gen`: kernel to C++. `elab`: surface to kernel. `put(s, k')`: carry a changed kernel back into
surface text `s`. `tok`: the token sequence without comments and white space; directives count as tokens on their line.

| | Law | Test | State |
|---|---|---|---|
| **L1** | `tok(gen(imp(c))) = tok(c)` for every file Clang accepts | corpus | held on 2,620 of 2,620 accepted files [built, T1]. Not proved for "every" |
| **L2** | `imp(gen(k)) = k` for every kernel text that `check` accepts | corpus, random damage | 2,619 of the 2,620 files; the exception checks its own line number. 300 random and 3,000 damaged kernels, none slipped through [built, T2] |
| **L3** | `elab(k) = k` if `k` has no surface form | corpus | toy: 3,081 of 3,081 [once, T3] |
| **L4** | `put(s, elab(s)) = s` | every tracked atto file | toy: 60,000 of 60,000 [once, T3] |
| **L5** | `elab(put(s, k')) = k'`, for every `s` without open holes | random edits of the C++ | toy: 30,784 of 30,784 [once, T3] |
| **L6** | after an edit, a surface line changes only if (a) its own generated lines were edited, or (b) it has a hole whose answer moved. `put` reports every line of kind (b). All other lines keep text and id | the same runs | not measured separately |
| **L7** | `elab` does not depend on the order of constraints, wires or late answers | shuffles | 0 differences in 20,284 sets from real code; later 27 in 43,985 with the published rules, 0 with those for strict text [built] |
| **L8** | in the generated C++, Clang's type and chosen overload equal the solver's at every former hole. Types without a spelling are compared by structure | every build | not built; needed only while solved types stay unwritten |
| **L9** | nothing is dropped; the opaque share is published with every L1 result, for the whole corpus | corpus | `kernel.md`, 13 |

- **Why tokens and not the AST.** Clang's JSON AST missed 34 of 154 one-fact edits, and its printer broke 8 of 22 files
  [once]. Equal tokens give an equal AST, except where a program looks at its own layout.
- **Behaviour needs no law.** There is no second semantics; a program means what the generated C++ means.
- L1 alone is cheap: one opaque line per file would satisfy it. **L9 gives L1 its value.** So L9 counts every statement
  body that stands inside a text, whatever the kind of its line, and the tests of a code base count too.

### A.2 `put` and the pin loop

**If answers are only offered, this loop is not needed**: every type stands in the text, no hole can move because of an edit elsewhere, and L5
and L6 are ordinary text work. The section stays as the answer to the counterexample.

The first version said that writing the changed line as a kernel line is "always correct". It is not. With
`let $_ a = $(0)` and `do usef(a)`, change only the call in C++ to `usei(a)`. The first line keeps its hole and now
solves to `int`, while the edited C++ says `float`. The rule is therefore a loop:

```
put(s, k'):
  repeat
    k = elab(s)                                    an open or conflicting hole counts as different
    if k = k': done
    for every surface group whose generated lines differ from k':
        only the answer of a hole differs    ->    pin: write the type that k' has
        anything else                        ->    write the lines of k'
  a surface group is a line with its wires and its grabs
```

- **It ends**, because every round turns at least one surface group into fixed text, and a text with no surface forms
  satisfies L3. In the toy it needed at most two rounds [T3].
- **L6 pays for L5.** A pinned hole is a second changed line. It is shown: "`a` stays `float` because you edited the
  C++". In the counterexample the result is `let float a = 0.0f` and `do usei(a)`: exactly the edited C++.
- If someone edits a solved type itself, `put` keeps the hole if the solver agrees with the new type, and otherwise
  writes the type. A solved type is never taken as a person's intent; a written one always is.
- A function with an open hole has no C++, so there is nothing to carry back.
- `put` needs no stored map. Generated C++ is not in git, but `gen(elab(s))` is deterministic, so the base is made again
  and compared, by tokens and not by white space.

**The toy is blunt**: it replaces whole groups, and one random edit in a function of 3 to 9 statements cost 19% of its
surface lines [once]. Being correct is settled by the loop; being useful is not. The next thing to try is a token patch
inside a grab's body or a wire.

### A.3 The complement

Generated C++ is not tracked, so everything needed later lives in tracked atto files.

| Fact | Kept |
|---|---|
| spelling of literals, `typedef`/`using`, parentheses, casts, `and`/`&&`, east const, designators | in the line, because it holds the source tokens |
| comments, `#include` order, `#define`, `#if`, pragmas | their own lines in place (`note`, `include`, `pp`, `off`) |
| missing braces, a trailing comma in an enum | flags on the kind word |
| paragraphs | one blank line |
| other white space and line breaks | **dropped** between lines, kept inside a text |
| positions of nodes | `x.atto.layout`; never in C++ |
| holes, wires, grabs, forms, links to concept graphs | the atto file; C++ cannot show them |
| accepted types | in the line, like any written type |

### A.4 Outside, stated plainly

- **Opaque lines.** `raw` keeps exact source that the graph cannot open. What is left after the changes: items that an
  `#if` or a brace macro cuts through, `asm`, and rare spellings. The first kind is the one that hurts. If `#if` chooses
  between two heads of one function, the whole function is closed. In the 11 code bases that were new to the mapper 1.13% of
  the tokens are opaque; the largest cause is a macro that supplies part of a statement, `EXPECT_EQ(a, b) << "text";`.
- **Macro arguments are text.** 39% of the tokens of atto's own test file stand in lines like `ASSERT_EQ(a, b);`. They
  are nodes with the arguments shown, not subgraphs.
- `__LINE__`, `source_location` and the text of `assert` may change with white space. One third-party file refuses to
  compile for this reason [once].
- One `#if` configuration has meaning at a time. The other branches are kept as text and shown grey.
- Files that Clang rejects are not imported.
- An atto function with an open hole has no C++. `build` refuses it and lists the holes.

### A.5 Inferred here, written there

| Slot | atto | C++ | Filled by |
|---|---|---|---|
| written | `let float x = e` | `float x = e;` | nobody |
| C++ deduction | `let auto x = e` | `auto x = e;` | C++, forwards only. `auto` is **not** a hole |
| hole | `let $_ x = e` | none until a person accepts an answer; then the type stands in atto as well | our solver offers, both directions |
| hole, type without a spelling | `let $_ f = [](int i) {..}` | `auto f = ...;` | C++, checked by structure |

- **Types that cannot be written.** A closure type, or a view that contains one, has no spelling, and `decltype` of the
  same text is another type. If the answer contains a type without a name that is visible at this point, and it equals
  the type of the hole's own initialiser, `elab` writes `auto`. If it does not equal it, for example because the wish
  comes from a use, the hole is reported as "no spelling" and stays open. Both compilers accept the `auto` form [once,
  T9]. For L8 two such types are equal if they come from the same lambda or class and have equal arguments.
- Import never makes a hole. *Relax*, which turned a written type into `$_`, is dropped: it only made sense while solved
  types stayed out of the text. *Pin* and *accept* are now the same thing.

---

## B. The core model

### B.1 Text and graph

```
unit      one C++ file: header, source or module unit
line      = indent kind[flag][@id] C++ text
children  = the lines indented below it
```

If the kind word is a C++ keyword (`if`, `for`, `return`, `try`), it is that keyword. Otherwise it only says what follows:
`let` local variable, `var` member or namespace variable, `fn` function with a body, `decl` declaration without one,
`type` class or enum, `do` expression statement. Text is the C++ itself, parentheses included.

| Graph element | Computed from |
|---|---|
| node | a line |
| input port | a name in the text that is a local, parameter or member; a hole; a pin |
| output port | a name the line declares or writes |
| data wire | definition to use. Two reaching definitions give two wires |
| bang | the next line in control flow. Drawn strongly where order could matter, faintly otherwise |
| frame | a line with children; an `if`, its `elif`s and its `else` are **one** frame with arms |
| type port | a template parameter, or a type inside the text |
| badge | derived: copies (with size), moves, may throw, suspends, unspecified order, destructors at the end of a frame |

**The kind word does not remove C++'s ambiguity by itself.** `do T(x)` generates `T(x);`, and C++ reads that as a
declaration of `x`. So `check` always generates, imports again and compares. It answers: "written `do T(x)`, C++ reads
`let T(x)`" [once, T2].

**Order.** Lines run in the order they stand in. Inside one expression the order is C++'s, and C++ leaves much of it
open. An imported `sub(next(), next())` gives 7 with one compiler and -7 with another. That is a property of the program:
the node gets the badge *unspecified order*, on both targets. What atto adds must not create new cases, so wires have
rules (B.3).

### B.2 Surface: everything atto adds

| Form | Meaning | Reduces to |
|---|---|---|
| `$_`, `$_name` | hole; the same `$_name` twice in one function is one unknown | the solution |
| `$(42)` | a number whose type follows from its use | `42.0f`, `42u`, ... |
| `$to(e)` | C++ converts `e` here by itself; names no type (C.10, `strict.md`). Not in the mapper yet | `e` |
| `wire $w EXPR` | a part of the next line's expression, drawn as its own node | spliced into the reader, with parentheses only if precedence needs them |
| `grab name($a, $b) [captures]` + children | a body used as a function; the pins are its parameters. A pin may have a type: `grab done(voice& $v) [&sum]` | a lambda |
| `${ f($0, $1) }` | a short grab without captures, inside an expression | a lambda |
| `iterate`, `lock` | atto's two idioms; later written in `meta` as library forms | a loop; a block with a guard |
| `meta fn`, `meta if`, `meta for`, `match`, `$refl(X)`, `$splice(v)`, `inverse` | compile-time code (D) | plain C++20 |
| `tap EXPR` | watch this value | nothing in release |
| `from graph#node hash=..` | link to a concept node | nothing |

Rules for names: `$_...` is a hole, `$0 $1 ..` are pins of the short grab around them, and any other `$name` must be
declared by a `wire` or a `grab` header. An undeclared one is an error. All of these are ordinary identifiers to Clang,
GCC and tree-sitter. A C++ identifier that contains `$` is imported with the `$` doubled.

### B.3 Wires, values, lifetime

**A wire never makes an object.** `use(G{}.r())` and `auto t = G{}; use(t.r())` run the destructor at different times
[once]. So there are two different things, never exchanged silently:

- `wire`: the same C++ tokens as before, only drawn apart. It is evaluated where its reader stands. A wire read in one
  arm of `?:` runs only if that arm does, which is exactly atto's lazy `select`.
- `let`: a C++ local, with storage and a destructor.

**Four rules keep a wire honest.** The first version had none of them, and reading the lines in order could then give
another result than the program [T6, T7].

| | Rule | Broken by |
|---|---|---|
| W1 | A wire has **one reader**, in the text of the next line below it that is not a wire, or in another wire between them. Never in a child line, never further down | a block with its own `x` between wire and reader; an assignment between them |
| W2 | The reader does not declare a name that the wire uses, also not as a lambda parameter or capture | `wire $w x * 2` read by `let int x = $w` |
| W3 | Of two parts of one reader that may have an effect, where neither contains the other, neither may be a wire, unless C++ orders them (`&&`, `\|\|`, `?:`, `,`, or an initialiser list in braces) | `wire $a next()` and `wire $b next()` read by `sub($a, $b)`: 7 with one compiler, -7 with another |
| W4 | A wire that may have an effect is not read in the head of a loop | it would run every turn and is drawn once |

- *May have an effect* is decided from the text and is conservative: an assignment, `++`, `new`, `delete`, `co_await`,
  `throw`, a volatile read, or a call of a function that is not known as pure. Known as pure: `[[gnu::const]]`,
  `[[gnu::pure]]`, and a short shipped list of `std` math functions.
- `check` refuses a violation and offers `let`. As lines in order, the example gives 7 with both compilers [once].
- On the canvas a wire node can be moved anywhere. Only its line has a fixed place.

**A second reader.** When a person connects a second reader to a wire, it has to become a `let`. That changes more than
storage: `wire $q cost(p)` read by `p ? $q : 0` becomes a call that always runs, and crashes on a null pointer. The
editor does it without asking only if **all** of these hold:

1. the first reader evaluated the wire always and once: not in an arm, a loop head, a lambda, or after `&&` or `||`;
2. no other part of the reader that ran before the wire may have an effect;
3. Clang accepts both readers after the change, so a value that can only move is noticed;
4. the value is new (`let auto n = e`) or has a place (`let auto& n = e`). It is not expiring.

Otherwise it asks, shows the C++ of each choice, and names the reason: "this would now run also when `p` is null".

Lifetimes are C++'s own. Destructors are listed at the bottom edge of a frame, moves are marked on the wire, a read
after a move is a warning. A copy is drawn only where C++ makes one: today's hidden 192 kB copy per video frame would be
a badge.

### B.4 Grabs

- **Ownership, not reachability.** The body is the children of the `grab` line. This removes today's nested-lambda leak
  and the two parameter algorithms that disagree.
- **The header lists the pins once.** Grabbing on the canvas computes it from the open pins, left to right; afterwards it
  is text that checker and generator both read.
- **Captures are written**, as a C++ capture list. The editor proposes: by reference if the receiver runs the body at
  once (`iterate`, `lock`, a listed library algorithm, a parameter marked `noescape`), otherwise it asks. Never a silent
  `[&]`, which dangles today.
- **Pins get names that hide nothing.** Pin `$v` becomes `v` only if no other identifier token `v` stands in the function;
  tokens after `.`, `->` and `::` do not count. Otherwise it becomes `v_1`, `v_2`, and so on, the first free one. This
  needs no name lookup and depends only on the text. In the counterexample a list `v` was counted wrongly, 3 for 9; with
  the renamed pin both compilers give 9 [once, T6].
- **After splicing, names are compared.** Clang must resolve every name of a wire or a grab body to the same declaration
  in the finished C++ as at its own line. The rules above should make this always true; the check catches what they miss.

**How a pin gets its type.** In this order:

1. it is written in the header;
2. the receiver declares a signature (`std::function<bool(voice&)>`, a function pointer, a `requires` that names it);
3. **ask Clang which types the receiver calls it with.** In the probe the grab is a generic lambda, `[](auto&& v)`. Clang
   instantiates its call operator, and the parameter types of those instantiations are the answer. If there is exactly
   one, the pin takes it;
4. several types, or none: the pin becomes `auto&&`, shown as "any type". That is correct C++ and no guess.

Rule 3 replaces the hand-made table of callback signatures of the first version, which could not describe
`v | std::views::filter(${ $0 > 0 })`, because `filter` never sees the range. Run on 11 library calls [once, T10]: nine
gave one type per pin, `filter` and `transform` in a pipe, `erase_if`, `sort` and `accumulate` among them. Two gave
several, `visit` and `filter` on a `const` vector. A stored `filter(${..})` with no range gave none. libstdc++ and libc++
gave the same answers. For this question the body is replaced by one that only returns the needed type. How often that
type is known before the pin is, was not tested.

A hole in the body of an "any type" grab that depends on such a pin stays open and says why.

### B.5 Example 1: the audio tick

atto's own classic: voices in a list, a grabbed body that decides which one ends. It runs on both targets. New voices
come through a queue without locks, voices live in fixed storage, and the function says that it must never wait.

```
fn float mix() noexcept [[clang::nonblocking]]
  let voice fresh
  while~ (started.pop(fresh))
    do voices.add(fresh)
  let $_ sum = $(0)
  do voices.drop_if($done)
    grab done($v) [&sum]
      let tick r = $v.gen()
      do sum += r.s
      return r.done
  wire $fed delay_line[head] * 0.7f
  let $_ out = sum + $fed
  do delay_line[head] = out
  return out
```

```
 +- mix() -> float ----------------------------------------- never waits ---+
 | +- while started.pop(fresh) -+                                            |
 | | voices.add(fresh)          |                                            |
 | +----------------------------+                                            |
 |  !                                                                        |
 | sum : float = 0 -----------------------------+------------------+         |
 |  !                                           | &                |         |
 | voices.drop_if(o) <----grab-- +- done (v: voice&) -> bool -+    |         |
 |  !                            | r = v.gen()                |    |         |
 |  !                            |  !                         |    |         |
 |  !                            | sum += r.s                 |    |         |
 |  !                            |  !                         |    |         |
 |  !                            | return r.done              |    |         |
 |  !                            +----------------------------+    |         |
 |  !        [ delay_line[head] * 0.7f ]--$fed--.                  |         |
 | out : float = sum + $fed  <------------------+------------------+         |
 |  !                                                                        |
 | delay_line[head] = out                                                    |
 |  !                                                                        |
 | return out                                                                |
 +---------------------------------------------------------------------------+
   ! = bang      types in lighter tone = solved
```

```cpp
float mix() noexcept [[clang::nonblocking]] {
  voice fresh;
  while (started.pop(fresh))
    voices.add(fresh);
  float sum = 0.0f;
  voices.drop_if([&sum](voice& v) {
      tick r = v.gen();
      sum += r.s;
      return r.done;
    });
  float out = sum + delay_line[head] * 0.7f;
  delay_line[head] = out;
  return out;
}
```

**"Never waits" is checked.** Clang's `nonblocking` attribute follows calls into visible bodies. With
`-Wfunction-effects` it accepts this function, and warns about the first version's `std::lock_guard` and about a
`std::vector::push_back`, each on its line [once, T12]. `check` treats that warning as an error. A function that runs on the audio thread must carry the
attribute; `check` refuses a callback without it, on the desktop too. GCC ignores the attribute.

What ran [once]: this C++, with a small queue and pool, printed 0.500 and 0.600 for two ticks with Clang, with g++, and
as wasm under node. The kernel text of this function passes `check`. The surface text was reduced by hand. No audio
worklet was run.

Offered here: `$v` by rule 3 above, `voice&` [once]; `sum`, `out` and the literal by C.4. The C++ exists once they are accepted.

### B.6 Example 2: coroutine, jumps, exceptions

Kernel only, so the token law applies. This text passes `check` [once].

```
fn seq<float> glide(float from, float to, int n)
  for~ (int i = 0; i < n; ++i)
    do co_yield std::lerp(from, to, float(i) / n)

fn int retry(dev& d)
  let int left = 3
  label again
  try
    return d.read()
  catch (const std::runtime_error&)
    if~ (left-- > 0)
      goto again
    do throw
```

```
 glide                              retry
 +- for i < n ----------------+     left = 3
 | co_yield lerp(..)          |      !
 | ===== suspends ===== float |     (again) <----------------------.
 +----------------------------+      !                             |
                                    +- try ---------+   goto       |
                                    | return read() |..throws..>+- catch runtime_error -+
                                    +---------------+           | if left-- > 0 --------'
                                                                | throw  --> caller     |
                                                                +-----------------------+
```

A suspension point cuts the bang line visibly. Locals that live across it are marked "in the frame".

### B.7 Example 3: concept, class, deduction guide

This text passes `check` too [once].

```
decl template <class T> concept Scalar = requires(T a) { a * a; }
type template <Scalar T> class smoother final
  access public
  fn explicit smoother(T k) noexcept : k(k)
  decl smoother(smoother&&) = default
  fn T operator()(T x) &
    return y += (x - y) * k
  access private
  var T k
  var T y{}
decl template <class T> smoother(T) -> smoother<T>
```

```
 [T : Scalar] ==type==> +- smoother<T> ------------- final, move only -+
                        | made by   (T k) noexcept | move              |
                        | does      operator()(T x) & -> T       [tab] |
                        | holds     k : T     y : T = {}               |
                        +----------------------------------------------+
   view as:  T = float | T = double
```

Inside the template `T` is a fixed unknown, not a hole; nothing may solve it. "View as `T = float`" shows types and dead
`if constexpr` branches for that instance and changes nothing.

### B.8 Mapping table: C++20 to atto to graph

`kernel.md` has the exact form. This table shows that every part of C++20 has a place, and how it is drawn. "Text" = C++
tokens inside a line.

| C++20 | Line | Graph |
|---|---|---|
| header, source, module unit | `unit` | outline of its entities |
| `#include`, header units; `module`, `import`, `export` | `include`; `mod`; `export` is a prefix in the text | edge between units; badge |
| other directives; inactive branch | `pp`; `off` | grey row; a tab per branch |
| macro in an expression, condition or head | text | expansion on hover |
| macro as a statement or declaration; with a body, `TEST(x) {..}` | `mac`; `mac+` with children | node with its arguments; frame |
| macro or `#if` that cuts through a construct; `asm` | `raw` | opaque node |
| comments | `note`, or inside a text | note |
| namespace, `extern "C" {}`, `export {}` | `ns` | frame |
| `using` in all forms, `typedef`, namespace alias, inheriting constructor | `use` | small node |
| variables with all specifiers and initialisers; several declarators; structured bindings | `let`, `var` | node, one output per name |
| pointers, references, arrays, member pointers, cv | text | type of the port |
| function, constructor, destructor, operator, conversion, literal operator, friend with a body | `fn` | expands in place, or opens as a subgraph; overloads as one stack |
| function without a body, `= default`, `= delete`, `= 0`, `friend`, `static_assert`, concept, deduction guide, explicit instantiation | `decl` | row; live value for `static_assert` |
| constructor initialisers, trailing return, `noexcept`, `requires`, ref-qualifiers, `virtual`, `override` | text of the head | port group "init"; badges; edge to the overridden function |
| function try block | `fn .. try` with `catch` lines | frame with handlers |
| class, struct, union, nested, local, unnamed; bases | `type`, `tail` | frame, base edges |
| enum; its trailing comma | `type`, `type,` with `val` | list |
| access labels; members, bit-fields, static members | `access`; `var` | section; port of the class |
| templates of all kinds, packs, partial and explicit specialisation | prefix in the text of the same line | type ports; stacked under the primary |
| pack expansion, folds, `typename`, `.template`, `requires` expressions | text | constraint as the port's label |
| `if constexpr`, `if consteval` | `if` | dead branch dimmed per instance |
| lookup, ADL, SFINAE, implicit instantiation | not written in C++, so not in atto | derived, shown on the node |
| expression statement; empty statement; block | `do`; `nop`; `block` | node; frame |
| `if`, `else if`, `else`; `switch`, `case` | `if`, `elif`, `else`; `switch`, `case` | one frame with arms |
| `for`, range-`for`, `while`; `do .. while` | `for`, `while`; `repeat` | loop frame; test at the bottom |
| `break continue return co_return goto`, label | the same words | bang to the target |
| `try`, `catch` | the same words | frame; throwing edges on request |
| lambda | text; a body with real statements is a `lam` child | attached frame |
| `co_await`, `co_yield` | text | suspension bar |
| all other expressions and literals; volatile, atomics | text | text, badges |

---

## C. The two-way resolve

**State.** This section is what was built and measured. Order, speed and the machinery hold. The rules for *applying* answers
do not: see "What was built, and what it decided". Answers are offered. C.3 and C.4 are the rules for text without conversion markers; C.10 has
those for text with them.

### C.1 Who does what

| Ours | A real compiler: Clang, one pinned release |
|---|---|
| holes, sets of possible answers, propagation, order of steps, budgets | parsing all C++, name lookup, ADL, access |
| pins of grabs, storage of a second reader, capture proposals | viability and ranking of overloads |
| inverses of constants and type functions | deduction, instantiation, concepts |
| reasons, conflicts, suggestions | constant evaluation |
| `put` and identity of lines | **the last word on the result** |

We re-implement no C++ rule, except the short list for built-in operators in C.4. Where we do not know, we ask or leave a
hole. **A function without holes does not use the solver at all**, so coverage of C++ does not depend on it.

### C.2 How Clang sees a hole

A function with holes gets a *probe*. The first version put a template copy beside the function. That failed in
`extern "C"` blocks, for members defined outside their class, and in local classes. The probe is now a **generic lambda
inside the function itself**: the same scope, the same access, no new declaration anywhere.

```cpp
float rack::tick(float g) {                                   // the real head, unchanged
  auto probe = [&]<class H0, class H1, class HV>() -> float { // one type parameter per hole
    H0 sum = lit<H1>();                                       // $_ sum = $(0)
    std::erase_if(v, [&](HV v_1) { sum += v_1.gen(g); return true; });
    return priv(sum);                                         // private member: allowed
  };
}
```

Value holes are a call of an undefined `hole<H>()`. A hole in the function's own parameter list becomes a parameter of
the lambda.

[once, T8] With the right solution filled in, Clang 23 and g++ 15.2 accept and run the probe in all of these: a free
function, a member defined outside its class with private access, a member of a local class, a function in an
`extern "C"` block, and a hole in a parameter. With a wrong solution Clang reports the call. For open calls, Clang's tree
lists the candidates. So C++'s own notion of a *dependent* expression produces our constraints, and nobody writes a second
C++ parser.

**`template` and `typename`.** A hole makes names dependent that are not so in the real function: `e.get<float>(0)` is
then rejected. Clang names the exact place and offers the word as a fix. The probe applies fixes for these two
messages only, parses again, and repeats while that changes something. The generated function never has the added words.

**As built**, an open hole is a template parameter declared straight into the scope and not a parameter of a generic lambda, so
nested lambdas stay ordinary. The generic form is only used where a lambda captures an open type by copy, because Clang crashes
there otherwise [built].

Limits: some errors stay hidden while a call is dependent, such as a wrong number of arguments, and we must find those. A
probe obeys template rules, so the plain generated code is always compiled as well. A function that is itself a coroutine
gets a lambda with another promise lookup when `coroutine_traits` looks at the parameters; its holes need written types
there. Holes in constructor initialisers are outside the lambda and need written types.

### C.3 Constraints

An unknown holds one of: *anything*; a *shape* such as `vector<$a>`; a *set* of at most 64 answers; one *answer*; or a
*conflict* that keeps both sides.

| Constraint | From | Forwards | Backwards |
|---|---|---|---|
| `same(a, b)` | one `$_name` used twice, template arguments | unify | unify |
| `init(e -> T)` | arguments, `=`, `return` | Clang checks the conversion | an open `e` is *asked for* `T` without `const` and `&`; an open `T` is asked for the type of `e` |
| `builtin(op, a, b, r)` | operators on arithmetic types | C++'s usual conversions | C.4 |
| `call(set, args, r)` | calls, class-type operators, constructors | overload resolution | removes candidates, then argument answers (C.6) |
| `grab(sig, body)` | grab into a callable | body gives the result | the order of B.4 gives the pins |
| `member(x, name)` | `x.name` | lookup | removes types that lack the member; never invents a class |
| `sat(C, args)` | concepts | yes or no | filters a set; never invents |
| `eval(f, args, v)` | constants, array sizes | Clang computes | inverse of `+ - * <<` by a constant; at most 256 inputs by trying all; a declared inverse |
| `tyfun(f, args, t)` | aliases, traits, `meta fn` | run it | D.3 |
| `lit(v, T)` | `$(v)` | | types that hold `v` exactly |
| `stage(gpu)` | shader functions | | removes `double`, 64-bit integers, pointers |

### C.4 Built-in operators and literals

A built-in `+=` accepts every arithmetic type on both sides. "Take the type that C++ accepts" therefore says nothing about
`sum += r.s`, and "take the other operand's type" gives a 16-bit sum for 16-bit samples, which overflows. The rule:

> **An open operand of a built-in arithmetic operator or comparison is asked for by the other operand:**
> - a floating operand asks for its own type;
> - an integer operand asks for its **promoted** type, so `int16_t` and `uint8_t` ask for `int`;
> - if one operator asks for a floating type and another for an integer type, the floating one counts;
> - a plain literal does not ask. It is only a *hint*: `sum += 1` hints at `int`, `sum += 2.5` at `double`.
>
> Shifts, subscripts, pointer arithmetic, container sizes and array decay ask for nothing.

Such answers are always marked *preferred*, never *forced*. A call or an assignment that asks for a type counts more than
an integer operand, but not more than a floating one: there the hole stays open.

**Literals come last, and only alone.** A literal takes its default (`int`, `long`, `double`) only if its unknown has no
asker and no conflict. If there are only hints, it takes `double` if one of them is floating, else `int`. A literal whose
unknown has askers that disagree stays open with it.

| Uses of `$_ sum = $(0)` | Answer |
|---|---|
| `sum += r.s` (float) | `float`, and the literal is `0.0f` |
| `sum += pcm[i]` (`int16_t`) | `int` |
| `sum += 1` / `sum += 2.5` / no use | `int` / `double` / `int` |
| `sum += f` and `sum += i` with an `int i` | `float` |
| `takes_float(sum)`, `sum += i` | `float` |
| a `float` and a `double` operand | open: both shown |
| an `int` and an `unsigned` operand | open: both shown |
| `takes_int(sum)`, `sum += f` | open: both shown |

[once, T5] The table was produced by a toy that has these rules. In real C++, `int` for the 16-bit samples gives 90000
and `int16_t` gives 24464. The rule does **not** protect from an overflow of `int`: three samples of 2^30 still wrap.
That is C++'s arithmetic, and a person who needs `int64_t` writes it.

[built] The real solver gives the same table. On real code these operator rules are often wrong: as written here, 36 of 167
types they gave on unseen code were harmful, and 16 of 139 after tuning.

### C.5 Algorithm

```
solve(function):                                   one function body at a time
  no holes?  every type comes from Clang; stop
  build the probe; walk its dependent nodes; collect constraints
  repeat
    NARROW   run constraints from a queue until nothing changes. A step may only remove answers,
             and only on a definite "no". A question still in flight counts as "no information".
    CONFLICT an unknown with no answer left is marked, both sides kept; the rest goes on
    wait until no question is in flight
    PROPOSE  from this one frozen state, collect everything the neighbours ask for:
               1. an unknown whose askers all ask for the same type takes it (C.4 says who counts)
               2. only if there is no such proposal: unknowns with no asker at all take their hint or default
             apply all of them together.
             If that fails: test each alone from the same state, drop those that fail, apply the rest together.
             If that fails too: refuse all proposals of that connected group; it stays open.
  until nothing is proposed
  write the kernel; Clang compiles the real function; compare types and chosen overloads (L8)
```

Four rules carry it:

1. **Order cannot matter.** Narrowing only shrinks sets, so its end state is unique. Proposals are computed from one
   state and applied as a set. In toys: 0 differences in 166,000 shuffles [once]; on real code 0 in 20,284 sets [built]. Taking the first answer that comes, as
   atto does today, made 471 of 500 graphs depend on order. The rules of C.4 look at the set of askers and not at their
   order, and were in the second number.
2. **Never ask for the *best* overload with an open argument.** Ranking can change when more is known, so it is asked
   only for complete types.
3. **No search.** Trying combinations is a separate command with a visible limit, started by a person.
4. **Two askers with two types is a question, not a rule.** `float` here and `double` there stays open and shows both,
   even though C++ would convert. Precision is the author's decision.

The unit of solving is one function body. Its own signature may contain holes, solved from its body and **never from
callers**, whose wishes appear as suggestions. An edit elsewhere cannot change this function. Exported signatures must be
written.

### C.6 Overloads backwards

A candidate is removed when no remaining argument type can make it viable, or its result cannot be what is wanted.
Removing is safe; choosing needs a rule, because "one left, so take it" fails on real headers. For `std::max(?, float&)`
Clang keeps two candidates: the obvious one, and the initialiser-list form with `T` free [once].

> A candidate may ask for a type only if C++, given that type, would pick this same candidate. It counts only if all such
> candidates ask for the same type.

`mix(?, 0.5f)` with `(float, float)` and `(double, double)`: `float` picks the first candidate, which asked for it.
`double` is ambiguous in Clang [once]. Answer: `float`.

An unqualified call with an open argument may gain candidates through ADL later. Its list is *open*: it may propose, never
exclude. The same holds for members of a class template whose argument is open, since a specialisation such as
`vector<bool>` can differ.

### C.7 Example 4: backwards through a call, a template and a constant

```
fn void feed(std::vector<Vec2>& out, ring<float, 5>& big)
  let $_ a = load<$_>("pos")
  do out.push_back(blend(a, 3))
  do big = grow<$_, $_>({})
```

with `Vec2 blend(Vec2, int); float blend(float, int); double blend(double, int);` and
`template <class T, int N> ring<T, N + 1> grow(ring<T, N>);`

```
 [ load<?>("pos") ]--a : ?--> [ blend(., 3) ]--Vec2--> [ out.push_back(.) ]
         ^                          ^                         |
         '---- Vec2 <--- one row returns Vec2 <--- wants Vec2 '
 [ grow<?, ?>({}) ] : ring<T, N + 1>  ==  big : ring<float, 5>     T = float,  N + 1 = 5  so  N = 4
```

```cpp
void feed(std::vector<Vec2>& out, ring<float, 5>& big) {
  Vec2 a = load<Vec2>("pos");
  out.push_back(blend(a, 3));
  big = grow<float, 4>({});
}
```

The C++ compiles; C++ cannot deduce the last line on its own [once]. The solved arguments are therefore always written
out. The solving was done by hand.

### C.8 Where it gives up

| Case | Behaviour |
|---|---|
| implicit conversion | not inverted: many types convert to one. The target type itself is asked for |
| through `auto`, `decltype`, `typename X<T>::type`, SFINAE | forwards only, unless D.3 has an inverse |
| `?.name` with an unknown receiver | open; "types here that have `name`" is a menu |
| concept on an unknown with no set | open; it checks later |
| non-linear constant, two unknowns | open |
| `std::abs(?)`, `std::to_string(?)` | several fit equally: open, menu |
| a type with no spelling that is not the initialiser's | open: "no spelling" |
| unknown function or template *name* | open; completion |
| depth over 32, set over 64, step budget spent | that group is marked "not solved: limit". Never a partial result, never silent |

**Bounds.** With `H` unknowns, set limit 64 and depth 32, an unknown can shrink about 96 times, so narrowing ends after
at most about `96 H` changes, each re-running only the constraints that touch it. Budgets count steps, never time, so
every machine gives the same result. **Cost:** the toy needs 0.3-0.4 ms for 1,000 nodes. Clang answers an ordinary
question in 0.03-0.08 ms and the first look at a new container type in 3.3 ms [once]. A whole real function takes 0.2 to 1.2 ms in the
median, but the worst takes about a second [built]. In general, inverting type functions and instantiating templates is undecidable, so limits are a feature and not
a shortcut.

**Determinism.** The same text, Clang release, standard library and target give the same bytes. All four versions stand in
the project file. A new library can still change an offer, but not a program, because accepted answers are written.

### C.9 What a person sees

| State | Look | Click |
|---|---|---|
| written | normal | |
| one answer | `float?`, lighter, dotted underline | the chain of reasons, alternatives, *accept*, which writes the type |
| several | `float or double` | each with its consequence; choosing writes the type |
| open | `?` | bounded query for types that fit |
| conflict | red wire, both types at both ends | smallest set of facts that cannot hold together; "convert here" |
| waiting | pulsing | |

Never colour alone. In a toy, the smallest failing set had a median of 2 constraints and at most 6 on 1,000 nodes [once].
A conflict is a marked hole; everything around it keeps its types.

**Incomplete programs** are normal in the editor and in `atto check`. `atto build` refuses open holes, conflicts, spent
budgets and unread files with a non-zero exit; today such cases can end in exit 0. `--stub` lets a function with holes
throw, so the rest of a live program still runs.

### C.10 Strict conversions

`strict.md` has the whole rule. In short:

- **Where C++ converts silently, the text has `$to(e)`.** `let int m = $to(s.size())`. The generator deletes it, so the C++ keeps its tokens.
- It names no type. A name is either what Clang knows anyway, or it is the answer that a solver should find.
- Free are tests, indices that are numbers, two operands of one type, and `T*` to `const T*`. Without these freedoms `src` would have 3,271 markers instead of 1,187.
- **Both types known and a marker missing: an error**, with a click that writes it. The other way round too.

What a use says about an open type:

| Use | Says |
|---|---|
| declaration, argument, `return`, without a marker | this type. `T*` or `const T*` if it is a pointer |
| operator or assignment to the open variable, without a marker | "this would fit". A class can have the same operator. It is certain only if the variable is an index or an open literal, and so a number |
| with a marker | "not this type, but it converts" |
| test, member call, template | nothing |

The rules of C.4 are off in strict text: no promoted operand, no hint, no default. A plain `0` in a declaration is an `int`.

**An offer therefore has two ranks**: *the text says so*, and *this would fit*. On complete text the first was never wrong in the test [built]. With a forgotten marker it can be, so it is still an
offer.

---

## D. Types as values

### D.1 Three tools

1. **C++20 itself**: templates, `constexpr`, concepts, specialisations. Kernel. A primary and its specialisations are
   drawn as the cases of one function on types.
2. **`meta` lines**: ordinary statements that run while atto compiles and can *produce lines*. This is atto's compile-time
   bang chain, in the same shape as run-time code and in another colour.
3. **Reflection**: one opaque value `info` for "a C++ thing", with the names of C++26's P2996: `members_of`, `type_of`,
   `identifier_of`. `$refl(X)` goes from C++ to a value, `$splice(v)` back.

A small interpreter in our compiler runs `meta` code: integers, strings, `info`, lists; `let if for return` and calls; a
step budget; no input or output. Facts about C++ types are questions to Clang. Clang's own constant evaluator cannot do
this, because nothing inside C++20 lists members or makes a type from a value. Real reflection is only in GCC 16 behind a
flag, so the web cannot use it.

### D.2 Example 5: a function on types, and a loop over members

```
meta fn type strip(type T)
  match T
    case $U*
      return strip($U)
    case std::unique_ptr<$U, $D>
      return strip($U)
    default
      return T

type struct particle
  var float x, y
  var std::uint8_t kind
  var unsigned alive : 1

type struct particle_soa
  meta for m : members_of($refl(particle))
    var std::vector<$splice(type_of(m))> $splice(identifier_of(m))
  fn void push_back(const particle& v)
    meta for m : members_of($refl(particle))
      do $splice(identifier_of(m)).push_back(v.$splice(m))
```

```
 T --> +- match -----------------------+        particle ==type==> +- meta for m --------+ ==lines==> particle_soa
       | $U*                -> strip --|--.       x : float        | vector<type of m>   |     x     : vector<float>
       | unique_ptr<$U, $D> -> strip --|--|       y : float        | named like m        |     y     : vector<float>
       | default            -> T       |  |       kind : uint8_t   +---------------------+     kind  : vector<uint8_t>
       +-------------------------------+ <'       alive : 1 bit                                alive : vector<unsigned>
```

```cpp
template <class T> struct strip_ { using type = T; };                      // only if C++ needs the function itself
template <class U> struct strip_<U*> { using type = typename strip_<U>::type; };
template <class U, class D> struct strip_<std::unique_ptr<U, D>> { using type = typename strip_<U>::type; };
template <class T> using strip = typename strip_<T>::type;

struct particle_soa {
  std::vector<float> x;
  std::vector<float> y;
  std::vector<std::uint8_t> kind;
  std::vector<unsigned> alive;
  void push_back(const particle& v) { x.push_back(v.x); y.push_back(v.y); kind.push_back(v.kind); alive.push_back(v.alive); }
};
```

The C++ was compiled and used, and `strip<unique_ptr<int*>>` is `int` [once].

`case` arms follow C++'s rule for partial specialisations: the most specialised wins, two equal ones are an error, and
text order means nothing. `default` is the primary template. That keeps the C++ form exact.

**Three ways down**, chosen by what is known:

| Argument | Result |
|---|---|
| known while atto compiles (usual) | only the answer appears: `int`, or the unrolled lines |
| a parameter of a C++ template | partial specialisations as above. For members, a generated description per type; a use looks like `members<T>::each(v, [&](name, value) {..})`. It goes through accessors and not member pointers, which bit-fields and references do not have |
| target with C++26 reflection | the same source with `^^T` and `[: :]`. Optional, later; no compiler here can test it |

**Private members are closed to us as to anyone.** Generated code obeys C++'s access rules, and `members<smoother<T>>`
fails on a private `k`. `members_of` lists a private member and marks it *no access*; using its value is an error on the
atto line. A type opens itself with one line, `decl template <class> friend struct atto::members`, which the editor offers
for types of this project. With it the example compiles with both compilers [once, T11]. It never edits a type silently,
and a library type with private state stays closed.

Limit: a type-making function on a `T` that only C++ will know cannot be served in C++20. That is an error naming the use.
If someone edits a produced line in the C++, `put` asks: change the generator, or unroll it here.

### D.3 Backwards

The first that applies is used, and the view says which:

1. **Constructors**: `vector<$_a>` against `vector<float>`. Always. A class made by a `meta fn` remembers its argument.
2. **Unfolding**: a call to a `meta fn` is opened if exactly one arm can still give the result, at most two calls ahead.
3. **Finite inputs**: run forwards for each and keep those that fit.
4. **A declared inverse**: `inverse soa = aos_of`. Its answer is run forwards again and must match.
5. **Stop.** The input stays open and the function checks forwards later.

Toy evidence, 200 random goal orders each, always the same outcome [once, T13]:

| Question | Answer |
|---|---|
| `rev(?) = list<int, ?, float>` | `list<float, ?, int>` |
| `rev(soa(?)) = list<vector<float>, vector<int>>` | `list<int, float>` in the toy; **open** on real templates if `rev` uses an accumulator |
| `len(?) = 3` | `list<?, ?, ?>` |
| `? + 1 = 5` | `4` |
| `soa(?) = list<int>` | conflict |
| `floats(?) = list<float>`, a filter | open |

[built] The same method on real Clang templates gives these answers for `soa`, `aos`, `len`, `N + 1`, `enable_if` and a `rev` written with
append. A `rev` written with an accumulator stays open, because a longer list is never ruled out. So how a function is
written decides whether it runs backwards, and the third row is a promise only for `meta fn`, where we can choose the form.

`strip(?) = int` also stays open: `int`, `int*` and `unique_ptr<int>` all fit.

---

## E. The file

### E.1 Example

```
atto 2
unit audio/env.hpp

include <cmath>
include <concepts>
ns namespace audio
  fn@k3f9 template <std::floating_point T> T soft(T x, T k) noexcept
    from main#envelope hash=8c1f2e
    note // soft knee above k
    if~ (x <= k)
      return x
    let T over = x - k
    return k + over / (T(1) + over)
```

The grammar is in `kernel.md`. An id stands after the kind word and not at the end of the line, because a comment, a
directive or a raw string can itself end in something that looks like an id.

### E.2 Rules

- **One writer.** `atto fmt` is the only printer of atto, for people, canvas and agents. It is idempotent; load, save, load
  is byte identical. It never changes a token of C++ text.
- **The C++ printer is ours** and needs no LLVM. The bundled clang-format can run afterwards for people, but only with 14
  options pinned. With its default style it reorders includes, splits strings and adds comments. In 42 of 42 files the
  pinned options kept all tokens and all lines [once, T4].
- **Order is meaning.** Two people who insert at one place get a conflict, and should.
- **Names connect, not ids or positions.** A rename goes through Clang and touches every reader, as in C++.
- **Ids on demand.** `@k3f9` appears only when something outside points at the line: a concept link, a pinned position, a
  watched value, a comment. All other lines are matched between versions: equal text under the same parent, then a tree
  diff. Ids are random, unique in the unit and never reused. So an agent writes files without ids and has one rule: *do
  not remove or copy an id.*
- **Derived facts are never written into atto**: no solved types, conversions, copies, destructors.
  `atto show --types` prints them for an agent. An accepted answer is no longer derived; it is text.
- **One `.atto` is one C++ file.** A `unit split` that produces a header and a source comes with the surface forms.

### E.3 Neighbours and git

| File | Tracked | If lost |
|---|---|---|
| `x.atto`, also when generated from a concept graph | yes | |
| `x.atto.layout`: `k3f9 120 340` per moved node, sorted | yes; on conflict take either side | automatic layout |
| C++, source map, objects, wasm | **no**, ignored build folder | built again |

**Not needed for now.** The lock file records types that are solved but not written. While answers are only offered there are
none. It stays here for the case that a later kind of answer proves safe enough to apply.

The first version wanted `check --frozen` to fail when a solved type changes, and had nothing to compare with. The lock
file is that thing:

```
atto-lock 1  clang 23.1.8  libc++ 23  wasm32
audio::mix  5c0e1f  sum float
audio::mix  5c0e1f  out float
audio::mix  5c0e1f  done.v voice&
```

One line per hole: the function with its signature, a hash of its text, the name or number of the hole, the answer.
Sorted, one section per target.

- `atto check` writes nothing. It shows a changed answer as a change: "`sum` was `float`, is now `double`".
- `atto check --frozen`, for CI, fails if an answer differs from the lock or is missing in it.
- `atto lock` accepts the new answers. A new library that changes a type is then a visible line in a review.
- The lock is never read as an input of the solver. Deleting it cannot change a program.

### E.4 Merge

A text merge is never trusted. `atto merge` (git driver, also used by halugraph) matches lines by id, then name and
signature, then tree diff. It takes changes to different lines from both sides and reports changes to the same line. Then
it always runs `atto check`: unknown names, duplicate ids, types that no longer fit. Today's worst case, a clean merge that
leaves a broken graph, becomes an unknown-name error.

### E.5 AI agents

An agent writes text, or sends operations (`insert`, `replace`, `move`, `wrap`, `rename`). It gets `atto check --json`:
line, state, candidates, smallest conflict. It writes types; where the request does not decide, it may leave `$_`, which is a
question to a person and better than a guess. A function with one is not built. It may also write C++ and run `atto import`. The text is mostly C++, which models know; how well they write atto
has not been tested.

---

## F. The view in halugraph

### F.1 Thousands of nodes: show fewer

| Sample [once] | Functions | Statements per function | Expression nodes |
|---|---|---|---|
| 27 files of atto | 334 | median 5, 90% at most 47, largest 523 | 68,329 against 6,796 statements |

A box per operator is 10 times too many, and about 9 of 10 functions fit in 60 nodes. halugraph's canvas is fluent with a
few hundred mounted nodes, while a drag step costs 240-690 ms with 500 or more. So:

1. **One canvas for the whole program, with semantic zoom** (decided by the owner). From afar the unit is an outline: types,
   functions, state, overloads stacked. Zooming in on a function expands it in place, where it can be edited; it can be
   pinned open. A call node can expand to the function it calls: that is the one real function, marked as such, not a copy.
   The same function can also be **opened as a subgraph** in its own tab. Both are views of the same text.
2. **A statement is a node, its expression is text in it.** Double click opens the operator tree with a type on every edge.
   `wire` pulls a part out for good.
3. **Bangs run down, data runs across.** Automatic layout; an untouched function reads like its code. Positions are stored
   only for nodes a person moved.
4. **Wires on demand.** A name with more than three readers or a long way to go becomes a chip, atto's named net. Selecting
   it lights all its readers.
5. **Chains are flat.** An `if` with its `elif`s and `else`, and a `switch` with its cases, are one frame with one row per
   arm. Each arm shows its condition and the first line of its body.
6. **Frames fold** to one line. Folded at first when over 40 nodes or nested deeper than four frames.
7. Below zoom 0.35 one canvas layer draws plain boxes. A drag moves an overlay and writes once on release.

`elif` helps less than hoped. In the worst file, atto's code generator, the deepest nesting goes from 18 to 12 levels and
the lines more than four levels deep from 414 of 1,413 to 289 of 1,463 [once]. A fifth of that file still opens folded.

Target: at most 150 mounted nodes. Not measured.

### F.2 What the user does

| Gesture | Change in the text |
|---|---|
| type in a node | replaces its text |
| pull a wire into empty space | menu of calls that take this type; new line, missing arguments are `$_` |
| drop a wire on an open pin | writes the name |
| pull out a subexpression | `wire` |
| connect a second reader to a wire | becomes `let` by the rules of B.3, or asks |
| drag nodes onto a callable port | `grab` with header and captures |
| drag a bang | moves the line; warns if two effects swap |
| click a hole | reasons, choices, *pin* |
| select nodes, "make function" | new `fn` with solved parameter types |
| choose "view as `T = float`" | nothing |
| switch between graph, atto and C++ | the same item, selection kept; C++ edits go through `put` |

### F.3 Is it atto, or C++ in boxes? The first usable version

The kernel alone is C++ in boxes. In the first version of this design everything that feels like atto came with the solver
or later, in step 6. That was the wrong order: **most of atto's gestures do not need the two-way resolve.** They need edits
on lines, and types that flow forwards, which Clang gives. So `wire`, `grab` and open pins move into the first version a
person can edit with (step 3 in H.2), and the solver comes after.

What a person has on that day:

| atto's gesture | What it does there | Without a solver, because |
|---|---|---|
| **Bangs beside data** | drag a bang to reorder; a second colour shows the data. Insert on a bang is atto's side bang: "after this, also do that" | order is the order of lines |
| **Pull a value, choose what it feeds** | drag from any output into empty space; the menu holds what accepts this type here, own functions first | the type is known forwards; Clang checks the candidates |
| **Open pins stay open** | a new node may have `$_` arguments. Only its function is not built; with `--stub` the rest of the program runs on | an open pin needs no answer to be shown |
| **Text with holes in it instead of boxes for `+`** | a node is a whole expression; dropping a wire on an open pin writes its name | text edit |
| **Pull a part out, push it back** | select `delay_line[head] * 0.7f`, get its own node with a name and a type, no copy made. Drop it into the reader to undo | `wire` is a splice of tokens; B.3 rules are text rules |
| **Lazy select** | a wire into one arm of `?:` runs only with that arm, and the drawing says so | the same |
| **Grab any nodes as a function** | select nodes, drop them on a callable port. No parameter list, no lambda syntax: the open pins become the parameters, what is used from outside the captures | the pin types come from Clang by the order of B.4 and are **written** in the header. The solver would only save writing them |
| **Functions and types as values** | drag a function onto a callable port, or a type onto a template argument | it writes the name |
| **Named nets** | a name with many readers is a chip | derived |
| **Always alive** | errors sit on a node; the rest keeps its types | one function at a time |

What is **not** there on that day: types that flow backwards, `$(42)`, `iterate` and `lock` as forms, `meta`.

**The laws hold for all of it.** Every gesture is an edit of lines and nothing else: there is no state on the canvas that
the text lacks, except positions. `wire` and `grab` with written types are reductions of text, so L3 to L5 can be tested
without the solver. An edit of the C++ side can turn a surface form into plain lines; it is then shown as such. And a
`wire` or `grab` is in the file: it is still there tomorrow, for an agent and in a diff. That is the difference to a viewer
that only draws C++ nicely.

**How we find out.** One session at the end of step 3: rebuild Example 1 on an empty canvas, starting from the types. A
kind word, a brace, a parameter list and a capture list may not be typed; expressions may. Then the owner makes three
changes to it of their own choice. Recorded: which edits were gestures, which went through the text view, and where they got
stuck. **If they do most of the three changes in the text view, the surface is redesigned before the solver is built.** A
solver would then make a view cleverer that nobody edits in. This has not been tried in any form.

### F.4 Where it runs

| Browser | Server |
|---|---|
| line parser, printer, edit operations, layout: our C++ library as wasm in a worker; tree-sitter for text being typed | solver and Clang; the only authority on types |

Editing never waits. Types arrive after a round trip; until then the old ones are dimmed. There is no second solver in the
browser: without Clang it could not answer overloads or concepts and would disagree with the first. The hosted page's
policy blocks wasm on the page itself and a worker is untested; the fallback is to apply operations on the server.

`.atto` is a third document kind with its own tab, canvas and store slice, not a `kind:` of the YAML graphs, which have no
types, nets or order. Reused: tabs, save and conflict rules, undo functions, Problems, change cards, watcher, agent tools,
compile queue, preview.

### F.5 Concept graphs and atto graphs

The link is stored **once**, in atto: `from main#envelope hash=8c1f2e`. The hash covers the concept node's type, action,
ports and links, not its position. One node may have many functions.

```
 concept graph "main"                                atto  audio/env.hpp
 +- envelope ----------------------+                 +- fn soft<T> ---------------+
 | "soft knee above a threshold"   |  Built as ----> | from main#envelope         |
 | in   level      T               |                 | if x <= k ...              |
 | in   threshold  T               | <------- From   | over = x - k ...           |
 | out  level      T   up to date  |                 +----------------------------+
 +---------------------------------+     T, T -> T: solved below, shown read-only above
```

- **Down.** "Built as" is an index computed from all `from` lines. If the hash differs, the item is *stale*. The agent
  regenerates it with the old text in view. The result is merged three ways (E.4), with the last generated version in git
  as the base, so hand edits survive.
- **Up.** A hand edit in atto marks the concept node "changed below" with the changed lines. An agent may propose new
  wording and a person accepts it. Never automatic, and there is no law here: prose cannot be derived exactly.
- **Ports are a contract.** The solved parameter and result types appear on the concept node's ports. Two connected concept
  nodes whose atto types cannot convert get a diagnostic on the *concept* wire. This carries two-way resolve into today's
  graphs without changing their format.
- **Errors** travel C++ to source map to atto line to `from` to concept node.
- A rename of a concept node rewrites `from` in the same save; today's links between graphs miss that on the canvas.

The step from concept to atto stays an agent's work, because concept nodes are prose. Everything after `.atto` is
deterministic and runs on the server.

---

## G. Targets

`atto` to kernel to C++20 to compiler. `#line` and a map file give errors and debuggers the atto line.

| | Desktop | Web |
|---|---|---|
| compiler | Clang or GCC | Emscripten, pinned |
| GPU | Dawn through the C header `webgpu.h` | the same header, Emscripten's port |
| audio | native callback | audio worklet |
| rule on the audio thread | `[[clang::nonblocking]]`, checked by the pinned Clang | the same check, so one function serves both |
| async | `co_await` | the same code; only the awaited object differs |
| exceptions | on | `-fwasm-exceptions` for every unit; without it a `throw` aborts |

Coroutines, concepts and exceptions ran as wasm, and a WebGPU triangle driven by `co_await` was drawn in headless Chromium
on a software adapter [once]. A real GPU, a visible canvas, native Dawn and an audio worklet were not run.

**One graph, two compilers.** Where C++ leaves an order open, desktop with GCC and web with Clang can differ. The surface
adds no such place (B.3). Places in the C++ itself get the badge *unspecified order*. Building the desktop with the same
Clang removes the difference, and is the default.

**Shaders.** An ordinary function marked as a shader is also compiled for the CPU, which gives tests.

```
fn [[atto::gpu]] $_ ridge($_ x, float sharp)
  return std::pow(std::max($(0), $(1) - std::abs(x)), sharp)
```

```
 sharp : float --> pow <-- max(0, .) <-- (1 - .) <-- abs <-- x : ?      gpu: no double in any set, so float
```

```cpp
float ridge(float x, float sharp) { return std::pow(std::max(0.0f, 1.0f - std::abs(x)), sharp); }
```
```wgsl
fn ridge(x: f32, sharp: f32) -> f32 { return pow(max(0.0, 1.0 - abs(x)), sharp); }
```

(The C++ ran; the WGSL was not validated.) The WGSL printer reads **Clang's typed tree** of the finished function and takes
a closed list: `float int unsigned bool`, vectors, matrices, plain structs, fixed arrays, structured control flow, and calls
to functions that qualify. Templates and `meta` are gone by then. Anything else is an error on the atto line with the
reason: recursion, allocation, exceptions, virtual calls, 64-bit integers, general pointers, `goto`. Buffer layouts are
checked, Tint validates the result, and a hand-written WGSL block is the escape.

**Watching values.** `wire<T>` is dropped, and so is a wrapper that returns its argument. Both change the program: another
overload is picked, a value that cannot move fails to compile, a temporary ends early [once]. Instead `tap` puts a
*statement* after the line, `atto::tap<id>(name);`, which copies the value into a lock-free ring. Only named values can be
watched; for a `wire` the view offers "make it a `let`" and says why.

**Hot reload.** Desktop: a separate host process loads the program as a shared library and swaps it between audio blocks; a
crash cannot reach the editor. State lives in one struct owned by the host. If its layout hash is equal it is kept,
otherwise members move by name and type with D's reflection. **The state struct must be open to that**: public members, or
the friend line of D.2. A member that cannot be read or moved is reset and listed. Function pointers, `std::function`,
virtual objects and live coroutines hold code addresses and are flagged. Web: a new module instance and a copy of the
state. None of this is built.

---

## H. Implementation

### H.1 Language, reuse, layout

**C++20.** The part that talks to Clang must be C++. The parser, printer, merge and `put` then share one library, native and
as wasm. The compiler's own source and its tests are its first corpus and must import themselves in CI.

| Reused | |
|---|---|
| the rules of `kernel.md`, with its test vectors | the importer and generator are written new, in C++ |
| the question service of the first experiment, 22 feature files, 154 one-fact pairs | start of the Clang side and of the law tests |
| toy solver and its fuzzer | algorithm and test method, not the code |
| today's inference tests | as a list of behaviours to decide again, and as a corpus for `mac+` |
| today's runtime | library called from atto |
| the main example | compiled once with commit `ec4f533`, the newest that compiles it, then imported as C++ and tidied |

Not reused: today's types, inference, code generator, file reader and editor.

```
atto2/docs/     this note, kernel.md
atto2/mapper/   importer, generator, law tests                 importer: the only user of LLVM beside resolve/
atto2/resolve/  probe, question service, solver, its tests
later: line/ (ids, fmt, merge, edits; also wasm), elab/ (surface, put, meta), wgsl/, tool/, runtime/
```

The question service is its own process: `open probe viable rank satisfied eval members define undo check`, as text. It can
crash, be restarted (Clang does not give memory back on undo) and be replaced when LLVM changes.

### H.2 Steps

Changed after the measurements. Strict conversions add no step: they go into steps 2, 3 and 7. What moved before: the solver goes from step 4 to step 7 and shrinks, because it may not fill in anything by
itself; the way from a concept graph to a running program does not need it and moves up.

| # | Content | Useful by itself | Gate |
|---|---|---|---|
| 0 | the two prototypes | told us whether to go on | **done.** Mapper: go. Resolve: four of six criteria fired |
| 1 | `import`, `gen`, `fmt`, `check` by `kernel.md` | any C++ as a reviewable outline | **reached with two reservations**: L2 on 2,619 of 2,620 files; opaque 1.13% on unseen code, but over 2% in single libraries. Open: a wider `mac` for `CHECK(x) << "text";`, and `raw` for one item instead of no import when L2 fails |
| 2 | read-only atto tab in halugraph: outline, function, frames, wires by name; types and errors from Clang; **where C++ converts, as a pill on the wire**, computed and not stored | a map of existing C++ code | the largest sample function pans smoothly; the same diagnostics as the compiler |
| 3 | **the first usable version**: edit operations, undo, ids, layout; `wire`, `grab` with written pin types, open pins, `--stub`; the gestures of F.3; **an error for a silent conversion between two known types, with the fix** | people edit C++ as an atto graph | L3, L4 and the hygiene checks; the session of F.3. **Imported C++ stops here**: no holes, no solver |
| 4 | `from` links, server-run builds, desktop and web target (was step 7) | concept graph to running page | one example on the desktop and in the preview |
| 5 | `put` for `wire` and `grab`, `atto merge`, agent tools; no pin loop, no lock file | the C++ side can be edited; agents work in it | L5, L6 under random edits; merge cases |
| 6 | `iterate`, `lock`; the main example runs, the audio check included | atto is back | the example on desktop |
| 7 | offers (was step 4): holes in graphs drawn by hand, each with a list of answers in two ranks (C.10) and reasons. Nothing is applied. `$(..)` only if a use for it shows, since a plain number is right in 99.4% of the cases | two-way resolve as a help while drawing | first: grabs measured on unseen code with many callbacks, which the prototype did not have. Then a session: how often the wanted type is in the list, how often a wrong offer is accepted, and **how often a person forgets a marker beside an open type**. Only if that is rare can the first rank be applied without asking |
| 8 | `meta`, reflection, inverses | types as values | the table in D.3 on `meta fn` |
| 9 | `tap`, host, hot reload | instruments | state survives a reload |
| 10 | WGSL | shaders in the same graph | Tint accepts; CPU and GPU agree within tolerance |

If everything after 2 is abandoned, a lossless C++ viewer in halugraph remains. If everything after 3 is, an editor.

---

## I. What happens to atto's ideas

| atto today | Decision | Why |
|---|---|---|
| two-way resolve | **reduced**: offers in graphs drawn by hand, step 7; none in imported C++ | measured twice: applied by itself it is wrong too often, or as soon as a conversion marker is forgotten |
| bangs beside data | **kept**, step 3; order is the order of lines | no hidden order |
| side bang | kept as a gesture, step 3: insert the next line | the same thing in text |
| grab any node | **kept**, step 3; owned, header stored, captures written | four known defects |
| inline expressions with holes | **kept**, step 3, now all of C++ | 10 times fewer nodes |
| pull on demand, lazy select | **kept** as `wire`, step 3 | exact in C++ (B.3) |
| named nets | **kept**, step 2: they are the C++ variables | |
| partial programs stay alive | **kept**, step 3; `build` is strict | |
| types, functions and names as values | dragging a name in step 3; in compile-time code in step 8 | D |
| compile-time bang chain | **kept** as `meta` lines, step 8, now with an evaluator | |
| literals with open type | changed: written `$(42)`, and only if step 7 finds a use | `42` must be C++'s, and is right almost always |
| undefined symbols as values | changed: a hole, or `$splice(name)` in `meta` | C++ has no such value |
| `iterate`, `lock` | kept as forms, step 6. `lock` is refused on the audio thread | good idioms |
| other fixed node types, 38 in all | dropped; library calls and C++ statements | do not scale |
| no silent conversions | **kept**: `$to(e)` where C++ converts by itself, steps 2 and 3; conversions without loss are marked too, unlike today | the generator drops the marker, so 1:1 holds |
| broadcasting `sin(vector)` | dropped; a library `map` | hides loops, changes overloads |
| shadow nodes | dropped | derived; they leak into files today |
| `f32`, `u8` | aliases in a small header | |
| `wire<T>` | dropped; `tap` | changes the program |
| layout in the file | moved out | diffs |
| separate host, hot reload | kept as a goal | never built |

### Biggest risks

1. **The resolve adds little to ordinary code. This happened.** It restores 63.0% of the unseen locals where plain `auto` restores 59.8%, and
   fills 34.1% of the holes that `auto` cannot fill. The earlier estimate (779 of 868 locals from the initialiser alone, 77 of the
   other 89 from uses) was made on 12 files and was too kind.
2. **It is wrong too often to act alone. This happened too**: 38.5 harmful answers in 1,000, or 18.0 without parameters of exported
   functions; the limit was 1. Strict text removes this while every marker is there, and 3.7% of the forgotten ones beside an open type bring it back unseen. What is
   left of the risk: a person can accept a wrong offer, or forget a marker, and neither was measured with people.
3. **It may still look like C++ in boxes.** F.3 brings ten of atto's gestures into the first usable version, and gives a
   session that can end the plan. What it cannot remove: the text in the nodes is C++, with its `&`, `::` and `<>`. For a
   person who liked atto because it was *not* C++, this is a loss that no gesture repays.
4. **`put` is correct and may be useless.** Without solved types it gets simpler, but the cost stays: in the toy one edit cost a fifth of the surface
   lines of a small function.
5. **Clang** in the product: size, memory, one pinned release, restarts, arm64 in the hosted image.
6. **atto without a resolve that acts.** The two-way resolve is the best known of the things that make atto unique. What remains at step 3 is wires,
   grabs, bangs and open pins. If that does not feel like atto, no later step repairs it.
7. **The wire rules may refuse too much.** Most calls are not known as pure, so W3 will often say "make it a `let`". How often
   was not counted.
8. **Code with `#if` or macros inside constructs stays closed.** The average on unseen code is 1.13%, single libraries reach 4% [built].
9. **The next code base may hold a form that the mapper refuses.** Two of four rounds of new code and the independent check each found one. It
   is reported and never silent, but the file is then not imported at all.

---

## Decisions for the owner

Questions 1 and 2 are decided, and so is the canvas (F.1, rule 1). The others are open. Questions 4 and 7 to 9 were changed or
added after the first measurements, 10 to 12 after the test with strict conversions.

| # | Question | Recommendation |
|---|---|---|
| 1 | Literals become C++'s: `1/2` is `0`, `42` is an `int`; the open literal is `$(42)`. This changes atto | **Decided: yes.** 1:1 fails without it. `$( )` also takes a constant expression, such as `$(1/2)` or `$(2*pi/48000)`, computed exactly and then given the type that is chosen for it. The editor flags a plain `1/2` where a floating-point value is wanted and offers the change with one click. Neither is built |
| 2 | Imported C++ loses its white space, except single blank lines; one fixed style comes out | **Decided: yes** |
| 3 | Fresh types only while the server answers; no second solver in the browser | **Yes** |
| 4 | *Preferred* answers are applied at once with a mark, not only offered | **No.** Without markers the limit on wrong answers was missed by far. With all markers there it was met, but not with one in ten forgotten. Offer only, and ask again after the session of step 7 |
| 5 | What do agents write by default: atto, or C++ that is imported? | **atto** for new work, so wires, grabs and links survive; import for existing code |
| 6 | LLVM becomes part of the hosted workspace image, for both processor types | **Yes**, needed from step 2. Its real size on arm64 must be measured first |
| 7 | Gestures before solver: step 3 is an editor without two-way resolve | **Yes**, more than before. The measurements leave no other order |
| 8 | A third tracked file, the lock, for units with holes | **Not now.** With offers there are no unwritten types |
| 9 | Is atto still worth it without a resolve that fills in types by itself? | **Yes, up to step 3**, because the mapper holds and the gestures never needed the solver. The session of F.3 then decides |
| 10 | atto keeps "no silent conversions": `$to(e)` where C++ converts, an error if it is missing between two known types | **Yes.** It is today's rule, it costs 4 to 39 markers per 1,000 tokens, and every such mistake was found |
| 11 | Are the markers of imported code written to the file, or only shown? | **Only shown.** All types are written there, so the marker says nothing that Clang does not know. In the file it would make other lines change with a type, and one text wrong for either desktop or web. In lines with a hole it is written |
| 12 | A stricter language: a marker also at `T*` to `const T*` and between different operands of an overloaded operator | **Not now.** It would close some of the known gaps (`strict.md` 1.4), not all: arrays, braces, lambdas given to a library and functions found through a class stay. The first alone adds 163 markers to the 1,187 of `src`; the second was not counted, and there the marker would stand where nothing is converted |

---

## Prototype plan, and how it went

The plan stands as it was written before the work. The results are in "What was built, and what it decided". Both prototypes were built, with
three unseen code bases for the resolve and eleven for the mapper. `put` was not tried with real C++.

**The riskiest claim:** *on real C++, a solver that refuses to guess fills most of the holes that matter, and does not fill
one wrongly.* No file format, view or generator is needed to test it.

**Material.** The atto compiler's own files, plus the third-party code bases of `kernel.md`, plus **one code base that nobody
has looked at yet**. Results on known code were flattering twice already.

**Build.** (a) A tool that replaces chosen types, template arguments and literals by holes and writes the probe (C.2). (b)
The algorithm of C.5 with the constraints `same`, `init`, `builtin`, `call`, `grab`, `member` and `lit`. (c) The question
service behind it. The original code is the answer key.

**Runs.** 1. One erasure at a time, everything else known. 2. *All* local types of a function at once. 3. All local types,
parameters of non-exported functions, literals and explicit template arguments at once. 4. Each of these with 20 shuffles.

**Report** for every kind of hole: exact, several offered, open, **wrong but compiling**, and separately whether a wrong
answer changes a chosen overload or a value. Answers from the operator rule of C.4 are counted apart. Beside it stands the
control: what plain `auto` would have restored. Report the time per function too.

**Stop or redesign if**

| Result | Then |
|---|---|
| any difference between shuffles | the algorithm is wrong; fix before anything else |
| more than 1 in 1,000 *applied* answers changes an overload or a value | *preferred* answers are only offered, never applied; measure again |
| run 2: under 70% of locals exact | the promise shrinks to grabs, literals and template arguments |
| run 3: under 30% of parameters exact | signatures must be written; only bodies are inferred |
| of the holes `auto` cannot fill, under half are filled | two-way resolve is ornament on ordinary code; keep it for graphs drawn by hand and stop at step 3 for imported C++ |
| median solve over 16 ms with a warm cache | types arrive visibly late; solve only on pause |

The thresholds are judgements, not derived. They were not changed afterwards.

**Result on unseen code:** no difference between shuffles; 38.5 harmful in 1,000 (18.0 without parameters of exported functions); 63.0% of locals;
25.7% of parameters; 34.1% and 22.4% filled; median 0.33 ms. So rows 2, 3, 4 and 5 of the table fired. Row 2 was measured again, as it demands:
with initialisers only, 40.5 in 1,000 without literals.

**Measured a third time with strict conversions** (`strict.md`, `resolve/STRICT.md`), same limits: rows 1, 2 and 6 pass on complete text, rows 4 and 5 fire on the new code.
Row 3 passes there with 71.3%.

**Second: the mapper** by `kernel.md`. The throwaway prototype passed one unseen library and stayed over the limit of 2% on
another. The real importer has to reproduce both numbers, on these and on one more code base. "Every construct has a node"
is then true for code without `#if` inside its constructs, and only for that. **Result:** the first number was reproduced (0.00% of 261,131
tokens). The second was not: on a larger set of files of the same library it is 0.54%, or 2.24% with exceptions switched off, against the 5.1% of
the throwaway prototype. {fmt} is over the limit with 2.57%, and with 4% without its bundled copy of GoogleTest.

**Third, before step 5: `put`** with real C++. L5 must always hold. If more than half of the edits near a surface form turn it
into kernel lines, editing the C++ side is correct but not worth offering. The toy does not decide this: there, about three
of four edits touched a surface line in functions made almost only of surface lines.

---

## J. Tests that must live in `atto2/`

Each holds the counterexample that broke the first version. "Ran" says what was run while writing this note.

| | Input | Must give | Ran |
|---|---|---|---|
| T1 | the corpora and the vectors of `kernel.md`; the enum, attribute, comment, try-block and `TEST(..) {}` files | L1, L2, opaque count | yes, in `mapper/tests` |
| T2 | damaged kernels; `do T(x)`; `if~` with two children; a dangling `else~` | refused or reported, never silent | yes, in `mapper/tests` |
| T3 | `usef(a)` edited to `usei(a)`; random edits of functions with holes, wires, grabs | L4, L5; lost surface lines counted | yes, toy with a table for types |
| T4 | the corpus through clang-format, pinned and default | tokens kept with the pinned options; the default breaks some, so the test can fail | yes: 42 of 42, and 29 of 39 |
| T5 | the table of C.4; 16-bit samples | those answers; 90000 | yes, in `resolve/tests`; the sum as C++ |
| T6 | a pin over an outer `v`; a wire over a block with its own `x`; `let int x = $w` | 9; refused; refused | the renamed pin with both compilers; the refusals not built |
| T7 | two `next()` wires in one call; a second reader of a conditional wire; a second reader of a `unique_ptr` | refused; asks; asks | the C++ on both sides; the checks not built |
| T8 | probes: `e.get<float>`, `extern "C"`, out-of-class member, local class, open parameter | accepted with the right answer | yes, both compilers. The loop that applies Clang's fixes: only the message and its fix were seen |
| T9 | a view over a lambda, a lambda in a hole | `auto`; L8 by structure | the C++ yes; L8 not built |
| T10 | pins of 11 library calls, on two standard libraries | nine with one type, two "any type"; the stored adaptor "any type" | yes, by reading Clang's tree |
| T11 | `members` on a private class, without and with the friend line | an error on the atto line; two members | the C++ yes |
| T12 | the audio tick, then with a mutex, then with `push_back` | accepted; two rejected | yes, Clang; result equal as wasm |
| T13 | type functions backwards, shuffled | the table of D.3 | yes, in `resolve/tests`, with the exceptions named there |
| T14 | a comment before each `;` and between random tokens of real files | L1, L2 | yes, in `mapper/tests` |
| T15 | functions that call themselves, compiled with two sets of parameter types | the same answers for both | yes, in `resolve/tests` |
| T16 | strict text that two types fit, compiled with both | nothing filled in | yes, in `resolve/tests` |

---

## K. What broke the first version, and what was decided

| # | What broke | Decision | Where |
|---|---|---|---|
| 1 | L5 and L6 cannot both hold; the fallback of `put` is not always right | rule changed: pin loop; L6 allows holes whose answer moved, and reports them | A.1, A.2 |
| 2 | Example 1 is not solved by the stated rules; a literal defaults too early | rule added for built-in operators; literals only without askers. Overflow of `int` is a limit | C.4, C.5 |
| 3 | the probe copy rejects legal code | rule changed: a generic lambda inside the function; Clang's own fixes for `template` and `typename`. Limits: some coroutines, constructor initialisers | C.2 |
| 4 | some solved types cannot be written | rule added: `auto` if it equals the initialiser's type, else open | A.5, C.8 |
| 5 | a short grab in a pipeline has no signature | rule changed: ask Clang for the instantiations; else `auto&&` | B.4 |
| 6 | wires and pins capture names | rules added: W1, W2, first free pin name, name check after splicing | B.3, B.4 |
| 7 | line order is not execution order for wires | rules added: W3, W4. Open order in the C++ itself is a limit, shown as a badge | B.1, B.3, G |
| 8 | a second reader changes more than storage | rule changed: four conditions, otherwise it asks | B.3 |
| 9 | the format in the table was not the one tested; it dropped tokens | format redefined and tested as written: comma flag, braces only directly after the head, `try` in the text of `fn` | `kernel.md` 3.4, 4, 5 |
| 10 | a comment before `{`, `;` or `)` swallows tokens | rule changed: text ends with a token; comments cross punctuation as `note` | `kernel.md` 6 |
| 11 | the opaque share was understated | `mac+` with a parsed body; every body inside a text counts; tests are in the corpus. Constructs cut by `#if` are a limit | `kernel.md` 9, 13 |
| 12 | Example 1 cannot run on the web | example changed; "never waits" is checked by Clang | B.5, G |
| 13 | the kind word does not remove C++'s ambiguity | claim withdrawn; `check` imports again and compares | B.1, `kernel.md` 12.2 |
| 14 | `~` with two children is silent | rule added: exactly one statement; dangling `else` refused | `kernel.md` 5 |
| 15 | generated descriptions cannot read private members | limit stated; a visible friend line opens a type | D.2, G |
| 16 | `else if` chains nest | `elif` line, one frame with arms. Deep nesting that is not a chain stays | F.1, `kernel.md` 4 |
| 17 | `check --frozen` has nothing to compare with | tracked lock file of solved types | E.3 |
| 18 | the formatter breaks the laws | the generator formats itself; 14 options pinned for anyone who runs clang-format | E.2, `kernel.md` 12.3 |
| B1 | built: applied answers are wrong 38.5 times in 1,000 on unseen code | rule changed: offers only | C, H.2 |
| B2 | built: under half of what `auto` leaves is filled | scope changed: no solver on imported C++ | H.2 |
| B3 | built: three ordinary forms stopped the import of a file | format completed for comments before `;`, enums from macros, lambdas in aliases; a broken item becomes `raw` | `kernel.md` 6, 8, 9, 11 |
| B4 | built: a use without a conversion marker does not always say its type | rule changed: operators, pointers and arrays only offer | C.10, `strict.md` 1.4 |
| B5 | built: with every marker there, still under half of what `auto` leaves is filled | no change of the plan: strict conversions are for reading and checking | H.2 |
| R3 | the design's own risk: C++ in boxes | gestures moved before the solver, with a session that can stop the plan | F.3, H.2 |
