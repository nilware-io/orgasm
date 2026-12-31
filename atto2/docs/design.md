# atto 2: the plan

**Status.** Fourth version. The first three made atto a second spelling of C++: every line mapped 1:1, and Clang decided every type. **That is given up.** atto is now a language of
its own, with its own checker. C++ is the input of the import and the generated output, and nothing else.

`language.md` defines the language. **Its first core is built**, in `core/`. This file has the decisions, what was measured, the file, the view, the targets, the steps and the risks. Where the two differ, `language.md` is
right.

| Mark | Means |
|---|---|
| **[built]** | measured with the programs in `mapper/`, `resolve/` and `core/`; details in `RESULTS.md` of the first two, in `resolve/STRICT.md`, and in `language.md` 13 |
| **[ran]**, **[counted]** | run or counted with a throwaway program that is not in the repository |
| no mark | a decision or an estimate. Not built |

## 1. Decisions

| Question | Decision | Before |
|---|---|---|
| What defines atto? | **atto itself.** Own types, own checker, own order of evaluation | C++, read by Clang |
| Import | **one way.** Afterwards the atto file is the source | both ways, with edits of the C++ carried back |
| Conversions of C++ | **written into the file by the importer**, with the target: `to<int>(n)` | shown by the view and not stored |
| An open type | **means "any type that fits"**; the function is generic, each use has its own types. A written `<T>` stays open, or it is an error | a hole that somebody should fill |
| A type that nothing decides | an error where it is needed. Only a lone number has a default, `int` or `float` | a list of offers |
| Two-way types | **kept, in another form**: a wire means "same type", so types travel both ways inside a function without guessing | a solver that guessed at C++ conversions; it failed |
| When does a person write a type? | only to restrict | on every function |
| 1:1 mapping back to C++ | **dropped as a property of atto.** `mapper/` stays as the front half of the importer and as its test tool | the central law |
| The solver, `resolve/` | **retired.** Nothing of it goes into the product. One part moves on: the code that finds each silent conversion of C++ | offers in hand-drawn graphs |
| Generated C++ | made from finished types, one function per use with other types. Never tracked in git, never edited | the same tokens as the atto |
| Libraries | foreign, with an interface in atto's words | ordinary C++ text |
| Growth | a small core first, then one feature at a time towards C++20 | all of C++20 at once, as text |
| Graph and text | both, always the same thing. A function expands in place, or opens as a subgraph | the same |
| Order of work | the language core before the graph view | the view first |

## 2. What was measured, and what it means now

**The mapper** [built]. All 2,620 files that Clang accepts, from 19 code bases, keep every token from C++ to the line form and back; 0.96% of 4,163,573 tokens stay closed. The importer can therefore rely on it to
read real C++, including comments and macros. It says nothing about understanding that C++: types, copies and destruction have to be added.

**The two-way resolve on C++** [built]. Of 1,000 filled-in types on unseen code, 38.5 compiled and changed the program; the limit was 1. It filled 34.1% of what `auto` cannot; the limit was half. With every
conversion marked it was safe but filled no more, and one forgotten marker beside an open type could change the program unseen. **The reason was C++**: it converts at almost every use, so a use shows what a type can become and not what it is.
In atto nothing converts silently, so that reason is gone. This is why the own checker may do what the solver could not.

**The first core** [built]. 11,594 random programs gave the same results in the interpreter and in six C++ builds, wasm included. 132,000 shuffles of the order found no difference; that is a test and no proof. What a function is said to need agreed with the real
check in 39,882 comparisons, also for functions that call themselves; in 4,437 of them the use was rightly refused, but the list did not say why. Building it corrected nine points of the rules, `language.md` 13.1. The core has only numbers,
`bool`, small options and functions.

**Four outside checks** [built]. One attacked the core with a program generator of its own, the other read the design and wrote 25 real functions in atto by hand. They found seven faults and several limits in the
core, and several gaps in the design. All faults were real; three of them made programs run differently as C++. They are repaired and have tests. **A second check attacked the repairs and found nine more faults**, some of them serious: a program could
print another number than the rules give, and checking a small program could go on without end. These are repaired too, `language.md` 13.4. **A third check attacked those repairs**: the order of lines, names or a second use could decide whether a program with lambdas that call each other was accepted.
This is repaired with a simpler rule. Nobody else has looked at the third repairs.

**Templates** [counted]. In template-heavy libraries a third of the converting places convert differently in different uses; in ordinary code 6 of 82. Such a template cannot become one atto function with its conversions
written down, and is imported as one function for each use.

**What import would write** [counted]. In this repository's `src`: 575 conversions, 326 copies and 438 `change`, about 11 marks for 1,000 tokens, and a dot at 2,225 members. 93% of the templates of ordinary code need only plain abilities of
their types; in template-heavy libraries 66%.

**Never tried, in order of danger:** that a person prefers this view to text; that the rules hold for data, references and destruction; that agents write atto well.

## 3. From C++ to a running program

```
 C++ --import, once--> x.atto <--edit--> graph
                         |
                       check  (types, needs, errors: the only authority)
                         |
                 finished types per use
                 /        |         \
            interpreter  C++       facts for the view
            (constants,  |  \
             tests)   desktop web
 list.atto, sdl.atto: interfaces of foreign code      list.bind, sdl.bind: how to write them in C++ (generator only)
```

**The checker** is one TypeScript library without dependencies. It runs in the browser while a person edits, and the same code runs under Node on the server, for agents and on the command line. Clang is not needed to edit or check atto.
The server's answer counts for build and save. In a prototype, checking again after one edit took 0.13 ms in the median for 1,000 generated functions and 0.37 ms for 5,000 [ran]; programs with data and libraries will be slower.

**The importer** needs Clang and stays C++. It is `mapper/` plus the conversion finder of `resolve/`, and new code that writes copies, moves, chosen functions and types. It is a tool that is run when needed, not a part of the editor.

## 4. The file

```
atto core 1
unit audio/env

fn@k3f9 soft(x, k)
  note soft knee above k
  if x <= k
    return x
  let over = x - k
  return k + over / (1 + over)
```

- **One writer.** `fmt` is the only printer, for people, canvas and agents. Load and save give the same bytes.
- **Order is meaning.** Two people who insert at one place get a conflict, and should.
- **Names connect**, not ids or positions. An id such as `@k3f9` appears only when something outside points at the line: a concept link, a moved node, a watched value.
- **Conversions are in the file. Found types and needs are not**: they are computed. `show` prints them.
- **Positions** of moved nodes are in `x.atto.layout`. If that file is lost, the automatic layout is used.
- Generated C++, objects and wasm are in an ignored folder.
- **Merge** works on lines by id, then name, then tree difference, and always ends with `check`. A clean text merge is not trusted.
- **Agents** write text or send operations, and read `check --json`. They leave a type out if any type fits, and write one only to restrict.
- **If imported C++ changes at its origin**, it is imported again, and the difference between the two imports is merged like any other change.

The kernel of `kernel.md` is not this language: its text is C++. Its files end in `.kernel`, and only the importer and its tests use it.

## 5. The view in halugraph

`language.md` 15 shows what is drawn. This is about size and use.

1. **One canvas for the whole program.** From afar it is an outline. Zooming into a function expands it in place; it can be pinned open. A call expands to the one real function it calls. The same function can be **opened as a subgraph** in its own tab.
2. **A statement is a node, its expression is text in it.** Double click opens the expression as a tree with a type on every edge. A box for every operator would be ten times too many: 68,329 against 6,796 statements in 27 files [ran].
3. **Bangs run down, data runs across.** Automatic layout; only moved nodes have a stored position.
4. A name with many readers becomes a chip. Selecting it lights its readers.
5. An `if` with its `elif`s and its `else` is one frame. Frames fold to one line.
6. Aim: at most 150 mounted nodes. Not measured.

**Gestures.** Each is an edit of lines; nothing lives only on the canvas, except positions.

| Gesture | Change in the text |
|---|---|
| type in a node; drop a wire on a pin | replaces text; writes the name |
| pull a wire into empty space | menu of functions that this type fits; a new line, missing arguments stay `$_` |
| grab nodes and drop them on a callable pin | `grab`: the open pins become parameters, **with open types** |
| pull out a part of an expression | a `let`, or a `wire` if it must stay lazy or must not be copied |
| drag a bang; insert on it | moves or adds a line |
| red wire between `int` and `float` | one click writes `to<float>( )` |
| restrict a pin | writes the type |
| select nodes, "make function" | a new `fn`, generic where nothing restricts it |
| choose a use, "as `float`" | nothing; shows real types |

- **`$_` in a file means "not filled in yet"**, as a value. The rest is checked and runs; the function itself is not built. For a type it does not exist: leaving the type out says "any".
- **`wire $w E`** draws a part of the next line as its own node without making a value. It runs where its reader stands, so a wire into one arm of `?:` runs only with that arm. It has one reader. Wires with effects must be read in the order they stand in. For a second reader it becomes a `let`; the editor asks if that would run something that did not run before.

**The test with the owner**, when editing works: build the audio example on an empty canvas, then make three changes of their own choice. If most of these happen in the text view, the surface is redesigned before anything is added.

**Concept graphs.** A line `from main#envelope hash=8c1f2e` links a function to a concept node, stored once, in atto. If the node changes, the function is *stale*, and an agent writes it again with the old text in view; hand edits are merged. The
types of the atto function appear on the ports of the concept node, and two connected nodes whose types do not match get a message on the concept wire. The step from concept to atto stays an agent's work, because concept nodes are prose. All after it is computed.

## 6. Targets

| | Desktop | Web |
|---|---|---|
| compiler | Clang or GCC | Emscripten, pinned |
| GPU | Dawn through `webgpu.h` | the same header |
| audio | native callback | audio worklet |
| exceptions, later | on | `-fwasm-exceptions` |

- **The same results on both**, for atto's own arithmetic. `sin` and other library functions may differ in the last digits; not measured.
- **Shaders.** A function marked for the GPU is printed as WGSL from atto's finished types, not from Clang's tree. Allowed is a closed list: numbers of 32 bits, `bool`, vectors, matrices, plain records, fixed arrays, ordinary control flow. The rest is an error on the atto line.
- **"Never waits"** for the audio thread is an effect that atto's checker follows through calls, as it follows "can print". Foreign functions state it in their interface. Clang's check of the same thing on the generated C++ stays as a second look: it accepted an audio function and refused a mutex and a `push_back` in it [ran].
- **Watching values**: a statement after the line copies the value into a ring. **Hot reload**: a separate host process; state is one record, moved by name and type. Both not built.

Coroutines, exceptions and a WebGPU triangle ran as wasm in a headless browser on a software adapter [ran]. No real GPU and no audio worklet was tried.

## 7. Steps

Sizes are estimates by comparison and not measured. **M** is about the mapper: 3,070 lines of C++ and its tests. **S** is a third of that or less, **L** two to three times, **XL** several L. The conversion finder and
solver in `resolve/`, 5,032 lines, are the comparison for L.

| # | Content | Size | Useful by itself | Done when |
|---|---|:-:|---|---|
| 0 | mapper, resolve, two prototypes of the new rules | | told us what to drop | **done** |
| 1 | **the first core**: parser, checker, interpreter, C++ generator, `check run build fmt show`, random programs | M | a small language that runs on desktop and web | the six gates of `language.md` 11.9. **Built. Attacked three times from outside and repaired three times; a look at the third repairs is open, and with it gate 6** |
| 2 | **read-only view of the core** in halugraph: expand in place, subgraph, needs at the port, choice of a use, conversion beads, errors on wires | M | generic functions can be seen and understood | the worked examples are drawn right; a person who did not write them can say what `x` needs |
| 3 | **data**: strings, characters, records, enums and `match`, lists, options, bits, globals, loops, `change take copy` | L + M | real programs without libraries | random programs for each; the 25 functions of the outside check again, this time run |
| 4 | **libraries**: interfaces and bindings, `grab`, shared ownership, cases, open operators, written `needs` with two types, `part` | L | the audio example on desktop and web | the example runs on both |
| 5 | **editing in the graph**: gestures, undo, ids, layout, open pins; programs of several units | M + S | people build in it | the test with the owner, section 5. **The plan can stop here** |
| 6 | concept links, builds on the server, merge, agent tools | M | from concept graph to running page | one example, both targets |
| 7 | **shaders**: WGSL for functions on numbers, vectors and plain records | M | the WebGPU half of what was asked | CPU and GPU agree within a tolerance. **The second place to stop: all that was asked for new programs, without importing C++** |
| 8 | **importer**: ordinary functions and records, the first 100 standard names as interfaces; then choosing by type, functions on types, packs, `const` | L + L + M + M | C++ files of ordinary code become atto | generated and original C++ pass the project's own tests; at most 1 in 100 functions calls something else |
| 9 | classes with destruction and virtual functions; exceptions; coroutines; references that say what they refer to; threads; fixed layout | L + M + L + L + S + M | `src` of this repository can be imported | each with its own random programs, one after the other; `src` runs after a round trip |
| 10 | watching values; hot reload | M | instruments again | state survives a reload |

**The sum.** With M = 3,000 lines, S = 1,000 and L = 7,500: steps 2 to 5 are about 25,000 lines, up to step 7 about 31,000, and all of it about 85,000, tests not counted. The core took 3,200 lines and 1,800 of
tests, so tests add roughly half again. These are estimates added up; the real number may be half or double. What has no rules yet (coroutines, exceptions, classes, packs, `const`) is the least certain.

- **After every step the importer grows with the language**, never ahead of it. A C++ file that needs more stays foreign, with an interface.
- **Signs to stop and think at step 8:** more than 25 marks for 1,000 tokens, or more than 5% of the calls in a new code base need a hand-written interface.
- Steps 1 to 7 need no Clang, except as the compiler of the output.
- Every step from 3 on needs rules that do not exist yet in the detail of `language.md` 11. Writing them is part of its size.

## 8. "Everything C++20 can do"

`language.md` 16 has the table. In short:

- The aim stays: what one can write in C++20, one can write in atto. With an own checker each feature has to be defined, checked, generated, imported, drawn and tested **by us**. That is steps 3, 4, 8 and 9, and together it is many times the core.
- **It is a direction and not a finished plan.** `language.md` 16 says for each feature whether it is built, has rules on paper, or is only an idea. Coroutines, exceptions, classes, packs and `const` are only ideas.
- What was free before is not free now. A line of C++ text could hold any C++; atto has only what was built.
- **Stays foreign, probably for good:** the insides of the standard library and of template libraries, inline assembly, compiler built-ins, `printf`-like C functions, macros that build code, tricks with memory layout. They can be *used* through interfaces.
- Imported code that uses a feature which is not built yet stays a C++ file beside the atto file.

## 9. What happens to atto's ideas

| atto today | Now |
|---|---|
| two-way types | kept: exact inside a function; callers never change a function |
| literals with an open type | kept, as plain `5`; no `$(5)` |
| **silent widening inside one family** (`u8` to `u32`), and iterator to what it points at | **taken away.** They have to be written; the editor can write them. Question 3 |
| generic nodes | kept; what is needed is visible at the port |
| bangs beside data, side bang | kept; order is the order of lines |
| grab any node | kept, step 3 and 4; what it uses from outside is written |
| pull on demand, lazy select | kept as `?:` and `wire` |
| inline expressions, named nets | kept |
| partial programs stay alive | kept; an error stays where it is |
| functions and types as values | functions in step 1, types in step 8 |
| compile-time bang chain, symbols as values | becomes `const` functions, step 8 |
| fixed node types, `iterate`, `lock` | ordinary functions that take a grab |
| `sin(vector)` for each element | dropped; a library `map` |
| shadow nodes, `wire<T>` | dropped |
| hot reload in its own process | kept as an aim, step 10 |

## 10. Risks

1. **The size of an own language.** Every feature of C++20 is ours to define, and this is where such projects end. Against it: a core that is useful alone, one feature at a time, and points where the plan can stop.
2. **Data, references and destruction may not fit the simple rules.** Everything that ran so far has only numbers and functions, or toys. Step 3 is the real test.
3. **Rule and test come from the same head.** Core, rules and random programs were written together, and their own tests showed no fault. The first attack from outside then found seven in a short time, the second found nine in the repairs, and the third found faults in those repairs again. So every later step needs one too,
   before anything is built on it, and repairs need one as much as new code.
4. **What a function needs can become unreadable.** In 2,000 random core programs 90% of the 5,095 generic functions need at most three things, and the longest list has 9 [built]. Real ones were not measured. With choice by type the list gets conditions.
5. **A far use changes a type**, and with it where a number overflows. The view shows it; it does not prevent it.
6. **Interfaces are promises written by people.** Too loose, and the error appears in generated C++; too strict, and good programs are refused. They age with the library. Every entry needs a test that compiles it.
7. **Imported code gets noisy.** 11 marks for 1,000 tokens in `src` is an estimate; dense small functions grew from 382 to 674 tokens [ran]. Code that works on bytes will be hard to read.
8. **Import can change behaviour** where C++ leaves the order open or the result undefined. The first is listed. The second is found only by the project's own tests.
9. **There is no way back.** Whoever imports a project leaves its C++ behind. For code that others keep changing, a foreign interface is the better choice.
10. **Limits against programs whose types never end** can refuse a valid program. They count depth and work and were chosen, not measured, `language.md` 11.4.
11. **It may still not feel like atto.** Only the test in section 5 can tell.

## 11. What was removed from this file

The older versions are in the git history. So that nobody follows an old rule:

| Gone | Instead |
|---|---|
| laws L3 to L8, `put`, the pin loop, the lock file | nothing: C++ is not carried back, and no type is stored that a person did not write. L1, L2 and L9 stay as tests of the mapper, `kernel.md` 12 and 13 |
| `$_` for a type, offers, ranks of offers, C++ rules for operators and literals | `language.md` 3 to 6. The old rules are in `resolve/DESIGN.md`, for reading the results |
| `$to(e)`, shown or stored | `to<T>(e)`, stored. `resolve/STRICT_RULE.md` keeps the counts |
| C++ text in atto lines, the table from C++20 to line kinds | `kernel.md` for the importer, `language.md` 16 for the features |
| `meta` lines, `match`, `inverse`, `$refl`, `$splice` | functions on types, `when`, `const`; reflection is not designed yet |
| types and errors from Clang | the own checker |
| the implementation in C++20, as one library | the checker in TypeScript; the importer stays C++ |

## 12. For the owner to decide

| # | Question | Recommendation |
|---|---|---|
| 1 | **One sign for division, or two?** Today `/` divides fractions and cuts off whole numbers. `1/2` is one half, because two written numbers are exact. But `let bits = 7`, `bits / 2` is 3.5, and the same line gives 3 if `bits` is a `var` or if the 2 stands in a function that gets `bits`. Nothing reports it. You had once decided that `1/2` is 0; that was to match C++ line by line, and that reason is gone | **Two.** `/` always divides and needs fractions; `div` cuts off and needs whole numbers. Then moving a number never changes a result. The price: `average(10, count)` with whole numbers has to say which one it means. The importer writes `div` where C++ cuts off. The core has one sign now; the change is small |
| 2 | **May a later line decide the type of a number?** `var sum = 0` becomes a `float` because of `sum = sum + level`, as today. It can also change results far away: after `var a = 200`, `a + a` is 400, and 144 as soon as some later line puts `a` into a `u8` | **Yes**, with every type that an edit changes shown in the view. The alternative: the first line decides, and more types have to be written. A `let` of plain numbers is not affected |
| 3 | **Must `u8` to `u32` be written?** Today atto widens inside one family silently, and you asked whether existing behaviour can be kept. With it, a wire means "this type or a smaller one", and types cannot travel backwards, which question 2 needs. In imported code it is rare: 10 of 1,187 conversions in `src` | **Yes, written**, but by the editor: it puts `to<u32>( )` into the file when such a wire is dropped. If you want to keep silent widening, question 2 has to be answered with no |
| 4 | **Do libraries stay foreign for good?** "Complete" then means the C++ that people write themselves. The standard library and libraries like it are used through interfaces written by hand or by an agent; about 100 names cover 92% of the calls that were counted | **Yes.** Translating them would be a larger project than the language |
| 5 | **Is a program for new work enough at first?** After step 7 one can draw, build and run new programs on desktop and web with shaders. Importing C++ and the rest of C++20 come after that and are more than half of the whole cost | **Yes.** Decide about steps 8 and 9 when steps 2 to 5 have been used |

The first core was built with the answers "one sign", "yes", "yes". 1 to 3 are each a small change in the checker now, and changing them later changes programs that were already written. 4 matters from step 4 on.
