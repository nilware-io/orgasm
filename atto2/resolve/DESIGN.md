# The design that this experiment tested

**Superseded.** This was the two-way resolve of atto 2 while atto was C++ with holes in it. It was built here, measured, and given up: see `RESULTS.md` and
`STRICT.md`. atto is now a language of its own, with its own checker; `../docs/language.md` has its rules and `../docs/design.md` the plan. **Nothing below describes
atto.** It is kept unchanged because the results, the tests and the source refer to it by section number. *Kernel* is C++ in line form (`../docs/kernel.md`). *Surface* means the forms that
stood on top of it: `$_` a hole, `$(5)` a number with open type, `$to(e)` a marked conversion, `wire`, `grab`. L8, H.2, F.3 and A.5 are sections of the old design that are gone. [once] = run with a throwaway
prototype; [built] = measured with this program.

### B.4 How a pin gets its type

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

`STRICT_RULE.md` has the whole rule. In short:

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

**Measured a third time with strict conversions** (`STRICT_RULE.md`, `resolve/STRICT.md`), same limits: rows 1, 2 and 6 pass on complete text, rows 4 and 5 fire on the new code.
Row 3 passes there with 71.3%.
