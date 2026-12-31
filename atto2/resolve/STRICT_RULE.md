# Strict conversions: the counts and the old experiment

**Mostly superseded.** This file belongs to the time when atto was C++ with marked conversions. What is valid now stands in `../docs/language.md`:

| Then | Now |
|---|---|
| a bare marker `$to(e)` that names no type | `to<T>(e)`, always with its target |
| the generator deletes the marker | the conversion is part of the program |
| markers of imported code perhaps only shown | **written into the file**, decided by the owner |
| tests, indices and pointers convert without a marker | conditions are `bool` and are written out; an index may be any whole number |
| `0` is an `int`, so `size_t i = 0` has a marker | `0` is a number and fits its place without a mark |
| Clang decides where something converts | atto's own checker; Clang only during import |

**Still valid:** the counts of sections 3 and 5, the list of C++'s silent conversions (1.2), which the importer has to find, and the cases where C++ text has two types (1.4). They are the reason why atto does not use C++'s
rules. The rest is kept as the definition of the experiment in `STRICT.md`. It is written in the present tense of that time.

---

The two-way resolve gets ordinary C++ wrong because C++ converts silently (`DESIGN.md`, section C). The idea tested here:
**atto has no silent conversions. Where C++ converts by itself, the importer writes a visible marker, and the generator leaves it
out again.** A use with a marker says only "something that converts to this". A use without one was meant to say exactly which type it
is. **That holds for a declaration, an argument and a `return`. It does not hold for an operator** (1.4).

This file is the rule, its price on real code, and the definition of the experiment. **The results are in `STRICT.md`.** The
rule was corrected after an independent check broke its first version; what changed is marked *corrected*. The marker was
implemented in the experiment (`resolve/`) only. Marks: **[counted]** = with a throwaway
Clang tool on the code bases of `RESULTS.md`; **[ran]** = run on examples; everything else is a decision or an inference.

## In short

- The marker is **`$to(e)`**: `let int m = $to(s.size())`. It names no type. Clang computes both, the view shows them.
- **Price** [counted]: 10.2 markers per 1,000 tokens on this repository's `src`, 24.8, 3.7 and 39.4 on the unseen code (13.7 for the last
  without two generated files). 10% to 29% of the statements have one. 0% to 1.9% of all statements become hard to read.
- That price needs four freedoms: tests (`if (p)`), indices (`v[0]`), two operands of one type, and the left side of `<<`. With every
  conversion marked, `src` would have 3,271 markers instead of 1,187.
- **What it can win is bounded** [counted]. Of the types that `auto` cannot restore, 57% of the unseen ones have at least one use
  that says the type exactly. The criterion asks for 50%. That count took operators as exact, so the true ceiling is lower.
- **Three leaks.** A marker that names its target tells the answer for a quarter of the locals that `auto` cannot restore. One that also
  names its source tells it outright. And in imported code even the *presence* of a bare marker was computed from the type that is then erased.
- **Weak spot: operators.** `x == 3` has no marker for an `int` and none for a `std::optional<int>`. One strict text can have two types.
- **Weak spot: the missing marker.** While a type is open, nobody can tell a person that a marker is missing, and the wrong type that
  follows passes every check. The experiment has to measure this case, not only perfectly marked text.

## 1. The rule

### 1.1 When

Take an expression as it is written, and the type that C++ gives it at the place where it is used. Drop references and the
outermost `const`, and let arrays and functions become pointers. **If the two types differ, a marker stands around the expression,
unless section 1.3 lists the place as free.**

- One marker per expression, however many steps C++ takes (`int` to `double` to a class is one).
- It encloses the largest text that is converted, parentheses included: `$to((a + b))`, `$to(-1)`.
- Whether a value can be lost plays no role for the rule. The view colours it.
- A written conversion has no marker: `(T)x`, `static_cast<T>(x)`, `T(x)`, `T v(x)`, `T v{x}`, `: member(x)` for a class. If the
  *argument* still has to become the parameter's type, the argument has one: `std::vector<int> v($to(n))`.

### 1.2 What needs a marker

| Conversion | Example | Marker |
|---|---|---|
| number to another number type, also without loss | `double d = i` | `$to(i)` |
| number literal | `size_t i = 0`, `float f = 1.0` | `$to(0)`, `$to(1.0)` |
| number, pointer or class to `bool`, **as a value** | `bool any = n` | `$to(n)` |
| enum or class used as an index or a count (*corrected*: was free) | `names[RED]`, `v[atomic]` | `names[$to(RED)]` |
| `T*` to `volatile T*`, `const` added further inside, `noexcept` dropped (*corrected*: was free) | `const char* const* p = argv` | `$to(argv)` |
| enum to number | `int k = RED` | `$to(RED)` |
| operands of two different arithmetic types | `i + d` | around each operand that changes: `$to(i) + d` |
| left side of a compound assignment that is computed in another type and converted back | `mask \|= POLLIN` with a `short` | `$to(mask) \|= POLLIN` |
| derived to base: pointer, reference, copy | `Status* s = new StatusPrinter(c)` | `$to(new ..)` |
| `T*` to `void*` | `memcpy(p, q, n)` | each argument |
| `0` or `NULL` to a pointer | `p = NULL` | `$to(NULL)` |
| constructor called silently; string literal, `nullptr` or lambda to a class | `std::string s = "x"`, `return nullptr` for a `shared_ptr` | `$to("x")`, `$to(nullptr)` |
| conversion operator called silently, lambda to a function pointer | `int v = atomic` | `$to(atomic)` |
| argument for `...` that is promoted | `printf("%f", f)` | `$to(f)` |
| `case` label of another type than the `switch` | `case 'g':` for an `int` | `case $to('g')` |
| element of a range-`for` | `for (double x : ints)` | `for (double x : $to(ints))`: each element. None in the four code bases |

**Why conversions without loss are marked too.** Today's documentation of atto allows upcasts within one signedness family (`u8` to `u32`). If they
were free, a use would say "this type or a smaller one", and the exactness is lost. Allowing them saves little [counted]: 10 of 1,187
markers in `src`, 43 of 717 in WasmFS, 0 of 87 in the WebGPU bindings, 76 of 753 in ninja without the generated files.

### 1.3 What is free

| Free | Why | What the use says to the solver |
|---|---|---|
| a declaration, an argument, a `return` or an assignment to a known variable, with equal types: also binding to a reference or outermost `const`, copy or move, array or function to pointer | the type is the same by 1.1 | **exact**, but see arrays below |
| both operands have one type, also where C++ promotes both: `c == d` with two `char`, `e == RED`, `a += b` | the operator is defined on pairs; what C++ computes in is a fact about the result | *corrected*: **exact only if the open operand is known to be a number.** Else it is one possible answer |
| an assignment **to** the open variable, `x = 7` | the class can have that operator | *corrected*: the same |
| `T*` to `const T*`, also in a comparison or in the arms of `?:` | no other object, no other value | **exact up to `const`**: two answers, `T*` and `const T*` |
| `nullptr` to a raw pointer | it is the null of every pointer type | nothing, only "a pointer", and that only in a declaration |
| a test: condition of `if while for do ?:`, operand of `! && \|\|` | "is there something" is an operation of numbers, pointers and many classes | nothing |
| an index that is a number, `v[i]`, `p[i]`; the size in `new T[n]` | a count, as with built-in arrays | "a number": then the operators beside it are exact |
| `p + i`, shift operands, unary `- + ~`, the condition of a `switch`, `++` | each operand stands on its own | nothing |
| the object of a member call; the left operand of an overloaded operator that is only seen as its base, `out << x` | lookup, not a conversion | nothing exact |
| template arguments, array sizes, enumerators, bit-field widths | constants; C++ itself refuses a loss | nothing. Not counted here |

- **The result keeps C++'s type.** `char + char` is an `int`, so `char d = $to(a + b)`.
- **An index can hide a change of value**: `v[i]` with a negative `i`. Built-in arrays have the same gap. Accepted for 462 markers in `src`.
- **An exact argument is exact for the parameter, not for the variable beside it.** `name = "x"` calls `operator=(const char*)`, and that fits
  without a conversion. So there is no marker, and it says nothing about the type of `name`. Library templates such as
  `make_unique<T>(args)` hide conversions in the same way.

### 1.4 Where a text without markers still has two types

*Corrected*: the first version said that such a use is exact, and an independent check showed that it is not. Each line has the same strict text for both types, compiles
with both, and means something else. They are now tests (`tests/two_types.cpp`).

| Text | Fits | Why no marker can stand there |
|---|---|---|
| `x == 3`, `x < 3`, `x = 7`, `w == "x"`, `x == y` | `int`; `std::optional<int>` or any class with that operator | nothing is converted: the class takes an `int` |
| `$_ o = $to(3)`, then `o == 4L` | `long`; `std::optional<long>` | the marker says that `3` is converted, not to what |
| `p == end`, `b ? p : end`, with `const T* end` | `T*`; `const T*` | adding `const` is free |
| `post(e)` | the parameter's type; a class that brings its own `post` | C++ also looks where the type of `e` was declared |
| `fill(b)` with `$_& b` | `char*`; `char[8]` | an array becomes a pointer without a marker |
| `std::string s{c}` | `char`; `const char*` | braces hold elements or arguments |
| `[]($_ x) {..}` given to a library | what the library passes; what that converts to | the conversion happens inside the library |

**What would repair it**, not built and not measured: a marker also where the two operands of an overloaded operator have different types, `o == $to(3)`,
and one at `T*` to `const T*`. The second alone would add 163, 40, 12 and 366 markers to the four code bases of section 3.
The first would make the marker say something else than "C++ converts here".

### 1.5 Literals

- **A plain literal means what C++ says** (decided): `0` is an `int`, `1.0` a `double`. So `let int i = 0` has no marker, and **that is exact
  evidence for `int`**. `size_t i = 0` imports as `let size_t i = $to(0)`.
- `$(0)` is something else: a number with an open type, which generates `0ul`. The importer never writes it, because C++ has `0` there and
  the tokens must stay.
- Literals are the largest group of markers in all four code bases. Making them free would cost the exactness of the plain `0`.

## 2. In the text and in the graph

### 2.1 Kernel text

```
marker = "$to" "(" expression ")"
```

- Allowed in every text that is C++, except in `raw`, `off`, `pp`, `include`, `note` and `mac`. `$to` is a reserved name; a `wire` or `grab`
  cannot have it. A C++ identifier `$to` is imported as `$$to` as before.
- A marker lies within one kernel line, because it encloses one expression. Around an opened lambda it reads `$to([n] {...})`.
- **The generator** deletes the tokens `$to` and `(`, and the `)` that matches. It needs no C++ parser and no types. The parentheses of the marker are never
  parentheses of the program.
- Token law L1 is unchanged: `tok(gen(imp(c))) = tok(c)`. L2 becomes stricter: `imp(gen(k)) = k` includes the markers, so **`check` finds
  every missing and every superfluous marker by the comparison it does anyway**. New is only that this comparison depends on types
  in other files.

[counted] All markers were put into the 223 files that have one in seven code bases (the four, and {fmt}, FTXUI, yaml-cpp), and taken out with this rule: all
files came back byte for byte, and no two markers crossed.

### 2.2 In the graph

- A marker is **a small pill on the wire at the reader's input**, `size_t > int`. It is not a node: it has no position and no bang.
- Both types are computed, never stored. Amber if the target cannot hold every value, or if a constructor or operator runs; neutral otherwise.
- On a literal the pill is only a dot, because the number itself does not look different to a reader.
- A free conversion in a test, an index or a promotion has no pill; the tooltip names it.
- The view can hide neutral pills. It never hides amber ones.

### 2.3 Written by hand

| Situation | What happens |
|---|---|
| both types known, marker missing | **error** at the wire: "`s.size()` is a `size_t`, `m` is an `int`". One click, *convert here*, writes `$to( )`. `check --fix` does it for a whole file |
| marker where nothing is converted | error, one click removes it |
| nothing converts the one type to the other | error without this fix. `$to` never makes a program legal that C++ refuses |
| C++ would need an explicit cast | the fix writes the cast, not a marker |
| the type is open, two exact uses disagree | no error yet: "`x` is `int` for line 3 and `long` for line 7". Each answer writes the type **and** the marker at the other use |
| the type is open, all exact uses agree, but a marker was forgotten | **nothing can be noticed.** The type is filled, and the program is consistent and maybe not what was meant |

The last row has no repair inside this rule. `let $_ n = v.size()` gives `size_t`; whoever wanted an `int` had to write `$to(v.size())`
before there was a type that asks for it. It is the same as `auto`, and as with `auto` one may say that the person asked for it.

### 2.4 When the C++ is edited

The importer computes all markers again; no stored state is needed.

| Edit of the C++ | In atto |
|---|---|
| `int m = s.size();` becomes `size_t m = ..` | the marker goes, in the line that was edited |
| the type of a variable or parameter changes | markers appear or go at **its other uses**, in lines that nobody edited |
| a type or an overload in a header changes | the same, in **other files** |
| an `#if` configuration or a target changes | the same. `size_t n = u`, with `uint64_t u`, has no marker on 64-bit Linux, where both are `unsigned long`, and one on wasm32, where `uint64_t` is `unsigned long long` |
| two branches merge cleanly, one changed a type and one added a use | a missing marker, found by `check`, repaired by `--fix` |

- **Law L6 needs a third exception**: a line may also change because a conversion in it appeared or went. `put` reports these lines.
- [counted] A variable of a number type has on average 3.8 (`src`), 1.2, 1.7 and 3.0 exact places; the median is 1 to 3, the largest 131. About that many markers
  appear if its type changes. It makes a silent change visible in review, and it makes diffs longer.
- **The fourth row is a flaw**: a text that is right for one target is wrong for another. `check` must use the pinned target and say so.
- **Decided since:** the conversions of imported code are written to the file. These rows do not apply to atto any more: import happens once, a conversion
  names its target and is not computed again, and sizes that differ between targets are types of their own (`usize`).

### 2.5 Templates

Inside a template a conversion can depend on the instance. Rule: **a marker stands only where no type in the use depends on a template
parameter.** A dependent use has none, `check` does not ask for one, and the solver reads it as "unknown", not as "exact". "View as `T = float`"
shows the pills of that instance.

| [counted] {fmt}, headers and tests | |
|---|--:|
| markers in the patterns | 329 |
| places that convert in at least one instance | 1,012 |
| of these, already known in the pattern | 292 |
| of these, converting in some instances and not in others | 282 (28%) |

So in template code most conversions stay without a marker, and strictness is not promised there. The four code bases have too few templates to show it
(3 to 70 statements each).

### 2.6 Macros

- An invocation that is a whole expression can stand inside a marker: `$to(NULL)`, `$to(MAX(a, b))`.
- **No marker inside an invocation**, neither in its arguments nor in its body. An argument can be used twice with two conversions, or turned into a string.
- The node shows "2 conversions inside". The solver reads every use inside an invocation as "unknown".
- [counted] 0, 35, 7 and 35 conversions of the four code bases are hidden this way, besides tests.

### 2.7 Places without text

A default argument at a call, `if (auto* p = f())`, and members that C++ writes itself convert without an expression that could be enclosed. They get no
marker, and `check` does not ask for one.

## 3. How many

The counter walks Clang's tree, compares each written expression with what C++ makes of it, and counts a place of a header once. Same files as in
`RESULTS.md`: 22 of 24, 16 of 16, 1 of 1 and 29 of 29 compile. As a check, **every conversion warning that Clang itself gives there (`-Wconversion`,
`-Wsign-conversion`, `-Wsign-compare`, `-Wdouble-promotion` and others; 523 sites) falls on a place that the counter found**: 338 on a marker, 176 on an
index and 2 on a `new T[n]`, both free by 1.3. For the other 7, all `-Wsign-compare`, the warning points at the operator and the marker is on its
operand. That shows no gap for numbers. For classes and pointers there is only the example file and reading of samples.

| | `src` | WasmFS | WebGPU bindings | ninja | ninja without generated |
|---|--:|--:|--:|--:|--:|
| tokens, all of the files | 116,484 | 28,902 | 23,564 | 62,165 | 55,089 |
| statements in function bodies | 9,050 | 2,014 | 532 | 4,724 | 3,988 |
| **markers** | **1,187** | **717** | **87** | **2,452** | **753** |
| per 1,000 tokens | 10.2 | 24.8 | 3.7 | 39.4 | 13.7 |
| per 100 statements | 13.1 | 35.6 | 16.4 | 51.9 | 18.9 |
| `$to( )` as a share of the characters | 1.5% | 3.5% | 0.2% | 5.9% | not counted |

The table was counted with the first version of the rule. The two corrections in 1.2 add 2 markers in all four code bases together [counted, with `resolve markers`].

"Per 100 statements" divides all markers, also those of globals, members and initialiser lists, by the statements. *Generated* are ninja's two lexers, with a table of 1,280 small numbers.
Tokens include inactive branches. Three more code bases as a comparison: {fmt} 22.7, FTXUI 62.7, yaml-cpp 14.4 per 1,000 tokens; FTXUI has large tables of numbers.

### By kind

| Marker | `src` | WasmFS | WebGPU | ninja | without generated |
|---|--:|--:|--:|--:|--:|
| number literal | 460 | 268 | 55 | 1,661 | 244 |
| number, every value fits | 36 | 77 | 2 | 233 | 49 |
| number, may lose a value | 24 | 148 | 0 | 174 | 93 |
| enum to number | 71 | 0 | 0 | 3 | 3 |
| number or pointer to `bool` | 0 | 1 | 1 | 3 | 3 |
| left side of a compound assignment | 0 | 3 | 0 | 6 | 6 |
| pointer to base | 0 | 7 | 7 | 27 | 27 |
| object or reference to base | 6 | 0 | 0 | 6 | 6 |
| pointer to `void*` | 13 | 17 | 7 | 54 | 46 |
| `0` or `NULL` | 0 | 8 | 0 | 90 | 87 |
| string literal to a class | 284 | 16 | 0 | 91 | 86 |
| `nullptr` to a class | 152 | 31 | 1 | 0 | 0 |
| number literal to a class | 0 | 8 | 4 | 0 | 0 |
| lambda to a class or function pointer | 18 | 7 | 0 | 0 | 0 |
| other class, by constructor or operator | 122 | 119 | 10 | 66 | 65 |
| class to a number or pointer | 1 | 1 | 0 | 0 | 0 |
| `case` label | 0 | 6 | 0 | 38 | 38 |

### What the freedoms save

Markers that would be added if the place were not free:

| Free by 1.3 | `src` | WasmFS | WebGPU | ninja |
|---|--:|--:|--:|--:|
| tests | 861 | 155 | 27 | 177 |
| indices of classes, `v[i]` | 462 | 8 | 0 | 49 |
| both operands of one type | 574 | 14 | 44 | 202 |
| left operand seen as its base, `out << x` | 187 | 0 | 0 | 0 |
| **markers if none of these were free** | 3,271 | 894 | 158 | 2,880 |

Not in this table, and free in any case: `T*` to `const T*` (163, 40, 12, 366) and `nullptr` to a raw pointer (156, 4, 40, 6).

### Expressions that become hard to read

*Hard* is a judgement: a line with three or more markers, or with one marker inside another.

| | `src` | WasmFS | WebGPU | ninja | without generated |
|---|--:|--:|--:|--:|--:|
| statements with a marker | 10.5% | 29.4% | 15.8% | 18.0% | 14.7% |
| with 1 / 2 / 3 / 4 / 5 or more | 795 / 115 / 26 / 14 / 1 | 491 / 86 / 13 / 1 / 2 | 81 / 3 / 0 / 0 / 0 | 598 / 202 / 26 / 18 / 8 | 493 / 54 / 20 / 18 / 3 |
| one inside another | 15 | 23 | 0 | 43 | 18 |
| **hard, of all statements** | **0.56%** (51) | **1.59%** (32) | **0%** | **1.88%** (89) | **1.33%** (53) |
| hard, of the statements with a marker | 5.4% | 5.4% | 0% | 10.4% | 9.0% |
| lines pushed over 100 columns, `$to(e)` | 27 | 0 | 0 | 0 | 0 |
| the same if the marker names its target | 126 | 41 | 23 | 205 | 45 |

In the first two rows declarations outside of functions that have a marker are counted with the statements. The worst lines are C interfaces and code that
works on characters:

```
if (fwrite($to(&id), $to(4), $to(1), file_) < $to(1))
return $to((c >= 'A' && c <= 'Z') ? ($to(c) + ('a' - 'A')) : $to(c))
```

The first shows a real cost: `fwrite` has a conversion for nearly every argument, and none of them is news to the reader. In the second `c` is a `char`: the
comparisons are free, and the marker around the whole says that the result is narrowed again.

## 4. Twelve examples

[ran] The C++ of each compiles with Clang 23 and g++; the markers were written by the counter, and removing them gave the file back. The kind words were added by hand.

**1. Literals and sums.** `sum += v[i]` offers `float`; a class could have this `+=`. `i` is an index, so it is a number, and `i < v.size()` is exact.
```
float sum = 0;                              |  let float sum = $to(0)
for (size_t i = 0; i < v.size(); ++i)       |  for~ (size_t i = $to(0); i < v.size(); ++i)
  sum += v[i];                              |    do sum += v[i]
return sum / v.size();                      |  return sum / $to(v.size())
```
**2. A declaration that narrows on purpose.** The plain `-1` says `int`; the assignment no longer says `long`.
```
int m = s.size();                           |  let int m = $to(s.size())
int depth = -1;                             |  let int depth = -1
depth = atol(t.c_str());                    |  do depth = $to(atol(t.c_str()))
```
**3. String literals.** The second and third are a written constructor and an exact overload.
```
std::string config = release ? "Release" : "Debug";   |  let std::string config = $to(release ? "Release" : "Debug")
std::string name("atto");                             |  let std::string name("atto")
name = "atto 2";                                      |  do name = "atto 2"
```
**4. The interface is meant, not the class.**
```
Status* status = new StatusPrinter(config);   |  let Status* status = $to(new StatusPrinter(config))
return status;                                |  return status
```
**5. Iterators.** With this standard library the comparison converts as well.
```
std::map<std::string, Pool*>::const_iterator it = pools.begin();  |  let std::map<std::string, Pool*>::const_iterator it = $to(pools.begin())
if (it != pools.end()) pools.erase(it);                           |  if~ (it != $to(pools.end()))
                                                                  |    do pools.erase(it)
```
**6. Computed wider and converted back.** `++` stays plain.
```
short mask = 0;                             |  let short mask = $to(0)
if (in) mask |= POLLIN;                     |  if~ (in)
                                            |    do $to(mask) |= POLLIN
mask++;                                     |  do mask++
```
**7. Tests are free, a `bool` value is not.**
```
if (p && q && !n) return true;              |  if~ (p && q && !n)
                                            |    return true
bool any = n;                               |  let bool any = $to(n)
```
**8. `nullptr`.** Free for a raw pointer, a constructor call for a `shared_ptr`.
```
Node* p = nullptr;                          |  let Node* p = nullptr
if (raw == nullptr) return nullptr;         |  if~ (raw == nullptr)
                                            |    return $to(nullptr)
```
**9. Characters. Hard to read.** `c` is an `unsigned char` and `'0'` a `char`, so both change. Two `unsigned char` do not need it.
```
if (c >= '0' && c <= '9') return c - '0';   |  if~ ($to(c) >= $to('0') && $to(c) <= $to('9'))
                                            |    return $to(c) - $to('0')
if (c == data[1]) return data[2] << 16;     |  if~ (c == data[1])
                                            |    return data[2] << 16
```
**10. Macro, lambda, `NULL`.** Three conversions inside `assert` are not shown in the text.
```
assert(write_to(fd, path.data(), 4) == 0);  |  mac assert(write_to(fd, path.data(), 4) == 0);
defer([n] { n->id = 0; });                  |  do defer($to([n] { n->id = 0; }))
if (ends_with(path, ".cc")) n = NULL;       |  if~ (ends_with($to(path), $to(".cc")))
                                            |    do n = $to(NULL)
```
**11. Template.** Only the first line is known without an instance. `T r = 0` converts for `float` and not for `int`.
```
template <class T> T f(const T& a, int n) { |  fn template <class T> T f(const T& a, int n)
  double scale = n;                         |    let double scale = $to(n)
  T r = 0;                                  |    let T r = 0
  r += a * n;                               |    do r += a * n
  return r * scale; }                       |    return r * scale
```
**12. A C interface and an atomic.** The explicit cast has no marker, three arguments do.
```
const char* end = (const char*)memchr(start, sep, line_end - start);  |  let const char* end = (const char*)memchr($to(start), $to(sep), $to(line_end - start))
static std::atomic<int> next = 1;                                     |  let static std::atomic<int> next = $to(1)
out[next++] = end - start;                                            |  do out[next++] = $to(end - start)
```

Examples 2, 3, 4, 5 and 12 have the shapes of failures 5, 7, 8, 9, 10 and 14 of `RESULTS.md`. [ran] Functions of the same shapes are in
`tests/strict.cpp`: none gives the wrong answer that was given then. `depth`, `status` and `config` come out right, by the plain literal and by the
`return`. What has only a marked initialiser stays open: `$to(..)` says "not this type" and no more. `sum` of example 1 is only offered.

## 5. What a marker reveals

Take a hole `x`, the erased type of a variable or parameter. The reader of the marked text learns this:

| In the text | Bare `$to(e)` | It names the target | It also names the source |
|---|---|---|---|
| `let $_ x = $to(e)`, `x = $to(e)` | `x` is **not** the type of `e`, and `e` converts to it | **the answer** | the answer |
| `y + x` with `$to(y)` | the common type is not `y`'s | often **the answer**: the common type is `x`'s if `x` has no marker | the same |
| `f($to(x))` | `x` is **not** the parameter's type, and converts to it | the parameter's type. The callee says it anyway, unless it is overloaded | **the answer** |
| `f($to(x + 1))` | the sum is not the parameter's type | the same | the promoted type of `x`: nearly the answer |
| `f(x)`, no marker, in an *exact* place of 1.3 | **`x` is the parameter's type** | the same | the same |
| `x == 3`, no marker | `x` is an `int`, or a class with that operator | the same | the same |
| a free, dependent or macro place | nothing | nothing | nothing |

**Naming a type is a leak or superfluous.** If Clang can compute the target while the hole is open, the name adds nothing. If it cannot, the
name depends on the hole and gives it away. This is why the marker of section 2 is bare.

[counted] How many holes are simply told, that is, have a marker that names their own type:

| | `src`: locals that `auto` cannot restore | unseen: the same | unseen: internal parameters |
|---|--:|--:|--:|
| holes | 441 | 465 | 284 |
| told by a target name | 107 (24%) | 123 (26%) | 14 (5%) |
| told by a source name | 9 (2%) | 58 (12%) | 12 (4%) |
| told by either | 115 (26%) | 151 (32%) | 25 (9%) |

This counts direct mention only; a promoted sum that hints at a type is not in it.

**The presence is a leak as well, of another sort.** In imported code the importer knew the type of `x` when it decided whether `f(x)` gets a marker. The missing
marker then says "equal", and this *is* the answer. Two readings:

- *As a language* it is fair. A strict text has a marker or it has none, and a solver may use what the text says.
- *As a proof that types can be worked out* it is circular. The information was put there by somebody who had the type. A person who draws a graph has
  it only if they thought of the type first.

So a good result with bare markers shows that **strict text determines its types**. It does not show that a person gets the types for free. The
variants `known only` and `forgotten` below are there to keep the two apart.

### The ceiling

[counted] For each hole: is there at least one use, initialiser or assignment in an *exact* place without a marker? Overloads are taken as solved and the
other end as known, so a solver can only do worse. **The count was made before the correction and takes operators as exact, so it is too high.** One number is not in it: a solver can also answer from uses that are not exact.

| | `src` | unseen |
|---|--:|--:|
| all locals | 86.4% of 1,244 | 81.5% of 1,145 |
| locals that `auto` cannot restore | 61.7% of 441 | 54.4% of 465 |
| internal parameters | 42.4% of 59 | 53.5% of 284 |
| exported parameters | 57.0% of 595 | 59.3% of 1,219 |
| **locals and parameters beyond `auto`** | **58.1%** of 1,095 | **57.3%** of 1,968 |
| the same without exported parameters | 59.4% of 500 | 54.1% of 749 |

- The limits for locals (70%) and parameters (30%) are within reach. **Half of what `auto` cannot fill is barely within reach**, and explicit template
  arguments, which probably gain little from markers, are not in the table.
- What is missing is mostly not marked but *silent*: holes that are only tested, indexed, called on, or handed to a template. For the unseen locals beyond
  `auto` these are 176, against 25 where every informative use has a marker. **Markers do not help there.**
- "Beyond `auto`" means here: the initialiser is missing or has a marker. The sets are close to those of the experiment and not the same (1,145 locals here, 1,097 there).

## 6. The experiment

The program, the code bases, the runs 1 to 3, the shuffles and the measure of harm stay those of `RESULTS.md`. The limits stay too: at most 1 harmful
answer in 1,000 applied; at least half of the holes that `auto` cannot fill; locals at least 70%, parameters at least 30% exact; no difference between orders; median under 16 ms.

### 6.1 How the solver reads strict text

| Use | Reading |
|---|---|
| exact place, no marker | *asks*, and only for this type. Two exact uses that disagree: open, both shown |
| operator, no marker (*corrected*) | offers this type. Asks only if the hole is a number: an open literal, or used as an index |
| the rest of 1.4 (*corrected*) | offers |
| `const T*` wanted, or a pointer comparison, no marker | asks for `T*` or `const T*`; fills only if another use decides |
| marker | does not ask. May only **refuse**: a type equal to the wanted one, or one that does not convert to it |
| unmarked literal in a declaration of the hole | exact: `int` for `0`, `double` for `1.0` |
| free, dependent or macro place | does not ask |
| nothing exact | stays open. No default, no hint, no "integer operand": the rules of `DESIGN.md` C.4 for types are switched off |

- **Strict check**: after solving, the conversions of the finished program must be the markers of the text, no more and no fewer. If they are not, the answers of that group are refused.
- Markers are not C++, so the probe gets the text without them and a list of their offsets. That list must be all that the solver receives.

### 6.2 Variants

| Name | Text that the solver gets | It reveals | Purpose |
|---|---|---|---|
| **none** | today's text, today's rules | nothing new | the base line; must give the published numbers |
| **bare** | `$to(e)` at every place of 1.2 | presence: equal or not equal | **the idea, and the one that the limits are applied to** |
| **target** | `$to<T>(e)`, `T` as computed from the original | presence, and the type of the receiver | a leak by section 5. Reported beside *bare*, and again without the holes that it tells |
| **source** | `$to<T, S>(e)` | presence, receiver and the type of `e` | a control that has to look very good. If *bare* comes close to it on told holes, look for a leak in the program |
| **target, linked** | `T` is written only if Clang can compute it while the hole is open; otherwise bare | by section 5 nothing more than *bare* | a test of the program: the answers must equal those of *bare* |
| **known only** | at every place where the presence depends on the hole, "unknown" instead of marker or no marker | nothing that came from the erased type | what can be worked out without the circle. The difference to *bare* is the value of the presence |
| **forgotten** | *bare*, but every marker whose presence depends on the hole is left out, and the solver believes the text | false exactness | the person who does not think of conversions: the last row of 2.3 |
| **forgotten, 1 in 10** | the same, for a random tenth of these markers, fixed seed | | how fast it gets worse |
| **bare, no check** | *bare* without the strict check | | how much the check alone does |
| **trusting** (*added*) | *bare*, read by the first version of 1.3: every operator is exact | the same as *bare* | what that mistake was worth, in answers and in harm |

*Depends on the hole* is decided in the probe: with the hole open, one of the two types of the place is dependent. That covers `x` itself, sums with `x`, and the operand beside it.

### 6.3 What to report

1. The table of stop criteria for *bare* on own and unseen code, and beside it for every other variant.
2. Harm split by whether the wrong program passes the strict check. A wrong answer that passes is one that nobody will be told about.
3. The holes that are told (section 5) apart from the others, for *target* and *source*.
4. What `auto` restores on the same holes. In strict text, `auto` for an initialiser without a marker is right by definition; that share is not an achievement of the solver.
5. Answers from an exact use, and why the rest is open: silent, marked, disagreeing, refused.
6. The leak test `own_signature`, with markers. Two versions of a function that differ only in the erased type must give the same answer **if their marked texts are equal**.

### 6.4 How to read the result

| If | Then |
|---|---|
| *bare* passes all limits | strict text determines its types well enough to fill them in |
| *bare* passes, *known only* is near *none* | the gain is the information in the markers. It helps when types are erased from finished strict text, and little while a graph is drawn |
| *bare* passes, *forgotten* is as harmful as *none* | the danger moved from the solver to the person. Filling without asking then needs something that notices a likely missing marker |
| *bare* is safe but fills under half | exactness cures the harm and not the gap; answers can be applied, but most holes stay with the person |
| *bare* is over 1 in 1,000 | either the reading of 6.1 is wrong for some place, or a place in 1.3 is not as exact as it says. Look at the cases before changing the rule |

## 7. Open points

- **More places like those of 1.4 may exist.** Three rounds each found some. The list is what was found, not a proof.

- Closed: whether the markers of imported code are written to the file. They are, as `to<T>(e)`.
- Closed: a marker that is right for one platform only. A named conversion is right on both.
- *Of that time:* **C interfaces.** `T*` to `void*` and literal arguments make up much of the hard lines. Making them free would cost little evidence, since a `void*` parameter says
  almost nothing about the pointer. Not decided; not counted apart.
- *Of that time:* **Tests free or not.** If they were marked, an unmarked `if (done)` would say `bool` exactly. The price is 861 markers in `src`.
- The counter looks at one configuration and one target per code base, and has not been checked by anyone else.
