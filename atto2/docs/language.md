# atto: a language of its own

**Status.** This is the definition of the language. **The first core, section 11, is built** in `atto2/core`: parser, checker, interpreter and C++ generator. The rest is not built.
Building the core and two outside checks showed several rules to be wrong or too vague. They are corrected here; 13.1 and 13.4 list them. `design.md` has the plan around the language: steps, risks, view, targets.

| Mark | Means |
|---|---|
| **[built]** | works in `atto2/core` and is tested there; numbers in 13.2 |
| **[ran]** | run with a throwaway checker, or as C++ with real compilers |
| **[counted]** | counted in real C++ with a throwaway Clang tool, not checked by anyone else |
| **[core]** | part of the first core, section 11, which is built |
| no mark | a decision, not built |

## 1. In one page

1. **atto stands alone.** Its types, its conversions and its order of evaluation are defined here. C++ is what the importer reads once and what the
   generator writes. No rule of atto asks how C++ would read a line.
2. **A wire means "the same type at both ends".** Nothing converts silently, so this is exact, and types can travel along a wire in both directions.
3. **A conversion is written in the file**: `to<float>(n)`. It always names its target.
4. **An open type means "any type that fits".** What a function needs from it is found in the function's body. Each use has its own real types.
5. **A type is written only to restrict.** A type name `<T>` stays any type: a body that would fix it is an error. If nothing decides a type, that is an error at the place that needs it. Nothing is guessed.
6. **C++ is printed from the finished types**, one function for each combination of real types. The C++ compiler decides nothing about types.

```
fn same(x)                         x : any type, needs  x == 3
  return x == 3

let a = same(5)                    x is an int here
let b = same(2.0)                  x is a float here, side by side
let c = same(some(3))              x is an option<int> here: "a 3 is in it"
```

## 2. Types and values

| Group | Types |
|---|---|
| whole numbers [core] | `s8 s16 s32 s64 u8 u16 u32 u64`; `int` is another name for `s32` |
| fractions [core] | `f32 f64`; `float` is another name for `f32` |
| others [core] | `bool`; `void`, "no value", only as a result |
| maybe nothing [core] | `option<T>`: `some(3)` or `none`. In the core, `T` is a number type or `bool` |
| functions [core] | every function and every lambda has its own exact type, which has no spelling |
| sizes | `usize`, `isize`: as wide as an address, and **never equal to `u32` or `u64`**, so one text is right on desktop and web |
| data | `string`, `list<T>`, `map<K, V>`, `array<T, N>`, `ptr<T>`; an `option` of anything, records, enums, classes |
| stored functions | `fn(int) -> bool`: forgets which function is inside, so different ones fit in one list |
| types | `type<int>` has one value, the type `int` |

- There is no "unknown" type. A type is known, or it stands for any type that fits, or it is an error.
- Whether something is read, changed or taken belongs to the parameter and not to the type (section 8). An open `x` never silently means "a
  reference to something".

## 3. Numbers [core]

- **`5` is a number and not yet an `int`.** It takes the type of its place, if that type holds it exactly. `300` as `u8`, `-1` as `u32` and `16777217` as
  `f32` are errors [ran].
- A number with a point or an exponent, or one that is not whole, fits only `f32` and `f64`. It is rounded once, to the nearest value.
- A number is exact and has no sign of its own for zero: `-0.0` is 0. A `-` on a value that has a type can give -0.
- **Numbers written together are computed exactly first.** `1/2` is one half; as an `int` it is an error and never silently 0 [built].
- **`let n = 5` names the number.** Each reader gives it its own type: one `n` can go to a `u8` and to an `f32` [built]. `var m = 5` is storage and has one type. So a `let` of
  numbers is safe from what a far line does with it, and a `var` is not (section 6).
- **Division has two signs** [built]. `/` divides and is for fractions: `7 / 2` is 3.5, and `4 / 2` is 2.0, a fraction too. `div` cuts off and is for whole numbers: `7 div 2` is 3. `%` is the rest of `div`. The wrong
  sign is an error that names the other one: *int has no /, that is for fractions; div cuts off, or convert to a fraction first*. A `/` between whole numbers therefore needs a conversion, `to<float>(a) / to<float>(b)`.
- **So a number may be moved, and the division stays the same division.** Put `7` into a `let`, a `var` or a parameter: `7 / 2`, `bits / 2` and `half(bits)` are all 3.5. If the new place has a whole type, there is an error and never another
  result. What a type does to every value still happens: a whole type wraps, and a fraction is rounded in its last digits. An exact number has neither.
- **If nothing else decides**, a whole number becomes `int`. One with a point, a fraction, or one that `/` divides becomes `float`: after `var bits = 7`, a line with `bits / 2` makes `bits` a `float`. This is the only default in atto. It is a fixed rule, the one
  behind `same(5)` and `same(2.0)`. If the number does not fit, as `3000000000` in an `int`, the person has to write a type.

## 4. Operators and conversions [core]

- `+ - * / div %` take two operands of one type and give that type. `s8 + s8` is `s8`. `/` is for `f32` and `f64`, `div` and `%` for whole numbers. `div` has the rank of `*`, `/` and `%`: they are read from left to right. Comparisons take two operands of one type and give `bool`.
- Conditions are `bool`. A number is not a condition: write `n != 0`.
- With an operand of open type, `x * y` says "`x * y` must exist, and all three have one type". A later library can bring its own `*` for its own type. In `x * 2` the 2 takes the type of `x`,
  so a type without numbers, such as a vector, does not fit there.
  **A `*` with two different types is never assumed**, such as a vector times a number. Leaving that open was tried and is too expensive (13.1, 3). It can be asked for: `needs T * float gives T`
  (section 9, not built).
- So `x * g` with a `float g` makes an open `x` a `float`. That is a consequence and no guess, and the port shows it. In `${ $0 * k }` with a `float k` the value is always a `float`. To
  take any number, convert `k` to the type of the value, which needs a name for that type: `fn T scale<T>(T x, float k)` with `return x * to<T>(k)`, then `${ scale($0, k) }` [built].
- **`==` and `!=` also compare an `option<T>` with a `T`.** Nothing is converted: `none` equals no value, and `some(a) == b` is `a == b`. So `x == 3` accepts an `int`, a `float` and an
  `option<int>`, and the number takes the type inside the option. This is the only operator with two different types.
- **There is one form of conversion: `to<T>(e)`.** `T` is a type or a type name of the function, as in `to<T>(n)`.

| Written | Meaning |
|---|---|
| `to<float>(n)` | the value of `n` as a `float` |
| `to<u8>(n)` with an `int` | keeps the low 8 bits. The view marks it as one that can lose a value |
| `to<int>(x)` with a `float` | cuts off the fraction; outside the range, the nearest end; not-a-number gives 0 |
| `to<u8>(7)` | the number 7, now fixed as `u8`. `to<u8>(300)` is an error |
| `to<T>(x)`, and `x` already has that type | allowed, does nothing. Generic functions need this |

**Why the target is always named.** A bare "convert here" would change its meaning when a declaration elsewhere changes. The earlier marker `$to(e)` had this
fault; it existed because a solver should find the type. That reason is gone. The bare form also hid the types of numbers in one of the worked examples (section 13).

**Today's silent widening** from `u8` to `u32` ends, and so does the step from an iterator to what it points at. **This takes away something that atto has now.** If widening stayed, a wire
would mean "the same type or a smaller one", and types could not travel backwards. **Decided: it is written, and the editor adds it.** When such a wire is dropped, the editor puts `to<u32>( )` into the file.
That comes with editing, `design.md` 7, step 5; until then a person writes it.

## 5. Generic functions [core]

**A parameter without a type is open.** The checker reads the body once and lists what the body asks of it:

```
fn average<T>(T sum, n)            sum : T, needs  T / T
  return sum / to<T>(n)            n   : any type, converts to T

average(10.0, count)               T is float     2.5
average(10, count)                 T is float     2.5, because / needs a fraction
```

- **The list is computed and never stored.** A stored copy would become wrong with the next edit. It is shown at the port, and a click leads to the line that asks.
- **It travels through calls.** If `outer` calls `inner`, callers of `outer` see what `inner` needs.
- **Each use decides.** Two calls with different types stand side by side. No caller can change a function, and no caller changes another caller.
- A type name `<T>` is needed only to say that two things have the same type, to name a target, or to let the use decide a result: `fn T zero<T>()`.
- **A written `<T>` stays any type** [built]. If the body would make it a real type, or one with another name, that is an error in the function, at the operator if there is one. So `a + (b - a) * t` with
  `T a, T b, float t` is refused, and `(b - a) * to<T>(t)` is right. So are `a < k` with an `int k`, `b < a` with `U b`, and `${ T y -> y + k }`, also if nobody calls that lambda. A parameter *without* a type
  may be narrowed by the body: nobody promised anything about it. **One gap:** `a == b`, with an open `b` that a later `b == k` makes an `int`, is not seen as an error. It stands in the list of needs, and a use
  that does not fit is refused.
- **A person can restrict** with a type, `fn same(int x)`. Later also with abilities: `needs a < b` (section 9).

**Lambdas are generic in the same way**, also when they are named, passed on and called with two types [ran]:

```
fn both(f, x, y)                   needs  f(x), which can be printed,  and  f(y)
  do print(f(x))
  return f(y)

let twice = ${ $0 + $0 }
do print(both(twice, 4, 1.25))     prints 8, then 2.5
```

What a lambda takes from outside is not generic: it has the one type that the variable has.

**A lambda can name its values** [built]: `${ x, int n -> x == n }`. With names, an inner lambda can use the values of the outer one, and a value can be ignored:

```
let add = ${ x -> ${ y -> x + y } }          add(1)(2) is 3, add(1.5)(2) is 3.5
let seven = ${ _x -> 7 }                      fits where a lambda with one value is wanted
```

`$0` cannot do either: it belongs to the innermost lambda, and the highest pin says how many values there are.

**Functions that call themselves** use the same types in each round, and need no written result: `fact(n)` works for `int` and `u64` [built]. The same holds for several functions that
call each other: together they have one set of types. It also holds when the function reaches itself through a lambda or as a value. **It cannot give itself to itself**: in `fn f(g, n)` the call
`f(f, n - 1)` would make a type that contains itself. `g(g, n - 1)` is accepted. **Nor can it give back or take a lambda that calls it**, for the same reason: `fn gcd(int a)` that returns
`${ int b -> b == 0 ? a : gcd(b)(a % b) }` is refused, and the error says why. A lambda that gets itself can do it: `let gcd = ${ g, int a -> ${ int b -> b == 0 ? a : g(g, b)(a % b) } }`, called as `gcd(gcd, 12)(9)`.

**A function whose result is only a number gives an `int` or a `float`** [built]: `fn h(a)` with `return 1` gives an `int`, and `k + h(true)` with an `s16 k` is refused. No parameter has a part in that number, so
the function settles it, and not the use. To let the use decide, write `fn T h<T>(a)`; else write the type, `fn s16 h(a)`. A lambda `${ _a -> 1 }` is read anew for each call and does take the `s16`.

**A lambda that calls itself** through a parameter is different, because a lambda is read anew for each call: **each call has its own types** [built]. This is the rule:

> **Recursion** is a call that comes back to the body in which it stands. That is so in two cases: it calls the same thing with the same functions among its values; or the called body leads back here, and the call
> gives the called thing to itself, as `g(f, g, n - 1)` does. Only functions count for this, never the types of numbers.
>
> The types of its values are finished first; a number there that nothing decides is an `int` or a `float`. If these are the types of the body it stands in, it *is* that body. Else it gives what it gives by
> itself, and the body that calls it decides nothing in it.
>
> **Any other call** gives what it gives by itself, and its use decides the numbers that it leaves open.
>
> **Only the call and the body it stands in count**, never what stands further out or who called first.

```
let w = ${ f, i -> i <= 0 ? 1 : f(f, i - 1) }                       the inner call has the types of the body:
let float a = w(w, n)                                                the 1 is a float in all rounds

let v = ${ $1 <= 0 ? 1 : $0($0, $1 - 1, to<int>($2)) }              called with a float $2, the inner call has other types.
let float b = v(v, n, k)                                             By itself it gives an int: two types. Write 1.0

return apply(${ x -> apply(${ y -> y + 1 }, 2) }, a)                 no recursion: another lambda is given
```

In `${ $1 <= 0 ? $2 : $0($0, $1 - 1, 200) }` the 200 is an `int`, and if `$2` came in as a `u8`, that is an error that asks for `to<u8>(200)`. The same text as a named function would use the `u8`.
**The way around such an error is always the same: write the type of the number**, `to<float>(1)`, `1.0`, or a type at the parameter.

This also holds for recursion through a function such as `fix`: in `fix(${ rec, n, s16 x -> n <= 0 ? x : rec(n - 1, 3) })` the 3 is an `int`, because `rec` itself does not say that it wants an `s16`. The error stands at the 3.

**A named function can be accepted where the same text as a lambda is refused.** It has one set of types, so its header takes part in its recursion at once. A lambda is read anew, so there a number has to say what it is.

If lambdas lead back to each other and no call in the circle gives the called thing to itself, then every call of the circle is recursion.

A lambda whose every way out calls it again with other types gives nothing by itself; that is the error *nothing decides*.

Calling itself with *other* types needs a **whole header**: every parameter and the result have a written type, as in `fn int depth<T>(T x, int n)`. Then the header is all that callers know.
What the body needs does not travel to them. It is checked for each use, and a limit stops it if it never ends.

**A program that needs very many types is refused**, also if it would end: the limits are in 11.4. The usual reason is a chain of functions that each call the one before twice with a function `f` as a parameter, because
every `f(..)` may give another type. A chain of 12 functions like `fn g2(f, x)` with `return f(g1(f, x)) + g1(f, f(x))` is accepted, one of 13 is not [built]. The way around it is to say that the results have the same type:
`fn T g2<T>(f, T x)` with `let T y = f(x)`, and so for each result. Then a chain of 60 is checked in 0.04 seconds.

**A lambda that nobody calls** is read too, once by itself and once for each use of its function. What it needs from a parameter is not in the list.

## 6. How a type is decided [core]

1. Written types count first.
2. Wires, assignments, arguments and `return` say "same type". All these are joined, in both directions.
3. An operator or a call is a *question*. It is answered as soon as its operands are known. All questions are answered **from one frozen state**, and the answers are
   applied together. Then again from 2.
4. When nothing moves, the operands and the result of each `+ - * / div %` that still waits become one type, and so do the operands of each `< <= > >=`. Then again from 2.
5. When nothing moves, the numbers that nothing decided become `int` or `float` (section 3), all at once. Then again from 2.
6. What is still open and touches a parameter is a requirement. Anything else is an error.

Because of step 3 the order of functions and of all steps inside the checker cannot change a type [built: 132,000 shuffles of 6,600 random programs, no difference. In an older core 500,000 shuffles of other programs found none either, and there was a fault: near a limit the order decided. So this is a test, no proof].

**What "both directions" gives a person**

```
var sum = 0                        sum is a float, because of the next line
sum = sum + level                  level : float
```

**And what it costs.** In `var m = 1`, `let h = m * 200`, `do byte(m)` the last line makes `m` and `h` a `u8`, and `h` can overflow. It is consistent, but a far use did
it. **It also changes results of lines before it** [built]: after `var a = 200`, `print(a + a)` prints 400, and 144 as soon as a later line says `let u8 b = a`. **Decided: this is wanted, and the view
shows every type that an edit has changed.** `changes` in the core finds them [built], 11.7. A division cannot change this way: `div` never becomes `/`.

It is not the old resolve. That one had to guess, because C++ converts at almost every use. Here a use says exactly one type.

## 7. Order, and what a program does

- **Left to right.** The operands of an operator and the arguments of a call run in the order they are written. In an assignment the value is computed first, then the
  place. `&&`, `||` and `c ? a : b` run only what they need. [core]
- **Whole numbers wrap** in their own type, signed ones too, equally on every target except for `usize` and `isize`, which are as wide as the target. A check build can report it. Division by zero stops the program. [core]
- **Fractions** are computed in their own type, one step at a time, rounded to nearest. [core]
- **Where the target still shows:** the width of `usize` and `isize`; the last digits of `sin` and similar library functions; how deep calls may nest; the memory rules of atomics, which are C++'s; and what
  a foreign function does, because atto checks its type and not its meaning.
- An unnamed value ends with its line, a named one with its block, in reverse order of their making, on every way out.

## 8. Data

Nothing in this section is built or was tried. An outside check wrote 25 real functions in atto by hand and found many of them without a rule. The rules below are the answer on paper; 8.3 says what is left.

### 8.1 Reading, changing, taking

| In the header | At the call | Meaning |
|---|---|---|
| `x` | `x` | read only. No copy |
| `change x` | `change x` | the function may change the caller's value |
| `take x` | `take x` | the value moves in; the name is gone afterwards |
| | `copy(x)` | a copy, always visible, because it can be large |

- **A value is all that it owns.** `ptr<T>` has one owner and belongs to the value: if `x` is read only, so is what its `ptr` holds.
- **`shared<T>` has several owners, `weak<T>` watches one.** What is inside can change although the name `x` is read only. So changing it is written at the place, `change x.at`, and the function
  gets the computed mark *changes shared `T`*, shown at its port like "can print". This is the exception to "read only", and it is visible.
- **`take` of a part**, `take self.items` or `take list[i]`, leaves the empty value behind: an empty list or string, `none`, an empty `ptr`. A type without an empty value cannot be taken out of a part.
- **One value cannot be given twice in a call if one of the two is `change`.** The checker refuses it where it can see it: the same name, or parts that may be the same.
- **A short name for a part**: `part p = self.items[i]` reads it, `change part p = ..` may change it. While `p` is used, the list itself cannot be changed.
- The last use of a temporary, and `return` of a local, move by rule.
- A result or a field that refers to something else says so: `refers to self`. The checker can use that against reading dead memory. How often a person has to write
  it is not known.
- What a grab uses from outside stands in a list, `[change sum, copy k]`.
- A generic lambda can stay generic in a field if the field's type is open: the record is then generic. A list needs one type for all, so there one writes
  `fn(int) -> int`. **No stored function can accept any type at run time.** Neither can C++.

### 8.2 The everyday parts

```
record hit                               enum shape
  string id                                circle(float r)
  var float distance = 0                   box(float w, float h)
                                           empty

match s                                  shared var int count = 0
  circle(r)                              fn void next() uses count
    return r * r * 3.14159                 count += 1
  box(w, h)
    return w * h                         for item in items
  else                                   for i in 0 .. n step 4
    return 0                             for i in 0 .. n down
```

| | Rule |
|---|---|
| **records** | fields with a type, and a first value if wanted. `hit(id: "a")` makes one. A field without `var` stays as it was made. Equality, copy, move and destruction follow from the fields. `record pair<A, B>` is generic |
| **enums and `match`** | a case can hold values, so this is also C++'s variant, and `option` is one of them. `match` has to name every case or have an `else`. An enum that C++ gave numbers keeps them, and `to<int>` reads them |
| **characters** | `char` is a type of its own, one byte of text, and `'a'` fits it. Two `char` compare directly. `c - '0'` does not exist; `digit(c)` or `to<int>(c) - to<int>('0')` does |
| **bits** | `and or xor shl shr` between two whole numbers of one type, and `not`. Words and not signs, because `&&` and `!` are taken for `bool`. A shift by the width or more gives 0; `shr` of a signed number keeps the sign |
| **globals** | `shared var` at unit level. A function that reads or changes one lists it, `uses count`; the checker computes the list through calls and shows it. First values are `const`, so there is no order of start |
| **loops** | over a list or anything with `size` and `at`; with `step`; backwards with `down`. Changing the list inside is refused; `erase_if` and similar take a grab |
| **several results** | a record. `let {a, b} = f()` takes it apart |
| **text output** | `write(change out, x)`, with one case per type. C++'s `<<` on a stream is imported as this |

### 8.3 What still has no rule

An `option` of a reference that is kept over several calls, class trees with a cast downwards, lists of types with their own length (packs), a buffer inside an object that moves to the heap when it grows,
tricks with raw memory, and coroutines (section 16). Of the 25 functions 7 need one of these or the unbuilt `needs T * float gives T`; 18 can be written on paper. That is one reader's judgement and no measurement.

## 9. Choosing by type, and types as values

- **Several functions with one name (cases).** A case fits exactly or not at all; there is no ranking by conversion. If several fit, the more specific one wins. Two equal ones are an error
  that names both lines.
- A name is *closed*: all its cases stand in one unit. Operators, and names marked `open`, may get cases in the unit of a type they work on. They are looked up there and **never
  at the caller**, so a call means the same everywhere.
- **`needs T * float gives T`** asks for an operator with two types. The body may then use it. The core never assumes one (section 4).
- **`needs a < b`** restricts by ability. Then the body may use only what is listed. `needs a < b, ..` means "at least this". Written needs take part in choosing a case, found
  ones never do: otherwise an edit inside a body could redirect callers.
- **`when x is string .. else ..`** is decided for each use. What an arm needs counts only for the types that reach it.
- **A function on types is an ordinary function** on `type<..>` values: `strip(type<list<U>>)` calls `strip(type<U>)`.
- **`const`** runs a function while compiling. It is the same language with the same results, without input, output or changeable global state, and with a step
  limit. A type can be decided backwards through a constructor (`list<T>` is `list<int>`, so `T` is `int`), not through a function on types.

A toy ran cases, `needs`, `when` and simple functions on types [ran]. References, taking, `const` and `refers to` were not tried in any form.

## 10. Errors

An error does not stop the rest: other functions and wires keep their types and still run.

| Error | Shown at |
|---|---|
| two types on connected wires | the operator, if both sides were known there; else every place that brought one. No side is called the wrong one |
| a use does not give what the function needs | the use, with a line to the node that asks, and the way there |
| nothing decides a type | the value itself |
| a number does not fit its type | the number, and what gave the type |
| instances never end | the call that starts it |

```
0.5 does not fit in int
  at       tune:  x * 0.5         the number 0.5
  because  x is int               use(n) -> tune(x)
  fixes    convert n to float | restrict x to float
```

A failing instance that is used in five places is shown at all five, because "the first one" would depend on order.

---

## 11. The first core

Built in `atto2/core`. It has numbers, `bool`, options of these, functions, generic functions, generic lambdas and conversions. It has **no** strings,
lists, records, references, cases, stored function types, `needs`, `const` or foreign functions.

### 11.1 The file

```
file   = "atto core 1" LF "unit " path LF LF { fn }        path = name { "/" name }
fn     = "fn" ["@" id] [type] name ["<" tname { "," tname } ">"] "(" [ param { "," param } ] ")" block
param  = [type] name
block  = LF, then one or more lines that stand two spaces deeper
line   = "let" [type] name "=" expr             | "var" [type] name "=" expr
       | name ("=" | "+=" | "-=" | "*=" | "/=" | "div=" | "%=") expr
       | "do" expr      | "return" [expr]       | "break" | "continue"
       | "if" expr block { "elif" expr block } [ "else" block ]
       | "while" expr block                     | "for" name "in" expr ".." expr block
       | "note" text
expr   = or [ "?" expr ":" expr ]               or  = and { "||" and }        and = eq { "&&" eq }
eq     = rel [ ("==" | "!=") rel ]              rel = sum [ ("<" | "<=" | ">" | ">=") sum ]
sum    = prod { ("+" | "-") prod }              prod = pre { ("*" | "/" | "div" | "%") pre }
pre    = ("-" | "!") pre | post                 post = prim { "(" [ expr { "," expr } ] ")" }
prim   = number | "true" | "false" | name | pin | "(" expr ")" | "to<" type ">(" expr ")" | "${" [ param { "," param } "->" ] expr "}"
       | "some(" expr ")" | "none"
type   = scalar | "option<" scalar ">"          scalar = "s8" .. "u64" | "f32" | "f64" | "int" | "float" | "bool" | tname
number = digits [ "." digits ] [ ("e" | "E") [ "+" | "-" ] digits ] | "0x" hexdigits
pin    = "$" digit                              tname = a capital letter, then letters or digits
name   = a small letter or "_", then letters, digits or "_"; not a word used above
```

- UTF-8, LF, one LF at the end. The header takes `void` as a result type too. An `if`, its `elif`s and its `else` stand at one depth.
- The first line differs from the `atto 2` of `kernel.md` on purpose: that is another format.
- `div` is a word like `let`, so nothing else can have this name. `div=` is written without a space.
- `fmt` prints one space between tokens where the examples have one, keeps parentheses, and keeps the chosen spelling of a type (`int` or `s32`).
- Any line may have an id, `@` and 4 or more of `0-9a-z`, directly after its first word: `let@k3f9 x = 1`. It is unique in the unit and has no effect on meaning.

### 11.2 Names

- Functions are visible in the whole unit, in any order. One name, one function. `print` is built in: it takes one number or `bool`, writes a line, and returns nothing.
  Options are not printed. `main` takes nothing; without it a unit can be checked and not run.
- A local name is visible from the line after its declaration to the end of its block. **It may not repeat** a name that is visible there, nor the name of a function.
- `let` and parameters cannot be assigned. A `var` can. The variable of a `for` belongs to its body and cannot be assigned.
- A function name used without a call is a value. The result of a `void` function is not a value: it can only stand after `do`, or be all
  that a lambda does. `return f(x)` needs a value.
- `$0 .. $9` belong to the innermost `${ }` around them. The number of values is the highest pin plus one. A `${ }` that names its values cannot use pins; an inner one still can.
- The named values of a lambda are parameters: they cannot be assigned, may have a type, and an inner lambda copies them like other locals.
- **A lambda copies the locals it uses, when it is made.** It may use `let`s, parameters and `for` variables. Using a `var` is an error in the core, because "copy" and "shared"
  would differ, and the list that says which comes later (section 8).
- `let n = E`, without a type, is a *named number* if `E` has only numbers, named numbers and `+ - * / div %`, a prefix `-` and parentheses. Each reader then has the exact
  value, with a type of its own.

### 11.3 Exact numbers

An exact number is a fraction of two whole numbers, each of at most 4,096 bits; more is an error. `/`, `div` and `%` by zero are errors. `div` and `%` need two whole numbers without a point; `div` cuts
towards zero, and `%` has the sign of the left one. A result *has a point* if it comes from `/`, or if one of its parts had a point or an exponent. So `4 / 2` does not fit an `int`.

`fits(v, T)`: for whole types, `v` is whole, has no point and lies in the range. For `f32` and `f64`: always, if `v` has a point or is not whole; otherwise only if the type holds
it exactly. A value that rounds to infinity does not fit. Rounding is to nearest, ties to even.

### 11.4 The checker

**State.** *Classes* of places that have the same type. A class has a set of known types (none, one, or more, which is *broken*), and the exact numbers standing in it. For each value of a number
at most 4 places are kept. A list of open *questions*.

**Types with classes inside.** `option` holds one class. A lambda holds the classes of what it copies and of the `<T>` it uses. **A function named inside its own group holds the classes of
the group's header, and so does a lambda whose body names such a function.** So it keeps its types wherever it is carried.

**What a body gives**

| Text | Joins | Asks |
|---|---|---|
| an expression of 11.2 that has only numbers in it | a new class that holds its exact value. The declaration of a named number gives nothing | |
| `let T x = e`, `var T x = e`, `x = e` | `x` with `e`, and with `T` if written | |
| `x += e` | the same as `x = x + e` | |
| `return e` | the result with `e`. A function without `return e` has the result `void`; one that has some must return on every path. `while true` without `break` counts as never leaving | |
| `if e`, `while e`, `!e`, `a && b` | each condition or operand with `bool` | |
| `c ? a : b` | `c` with `bool`; `a`, `b` and the result | |
| `for i in a .. b` | `i`, `a`, `b` | *whole*(i) |
| `some(e)`, `none`, `option<T>` | a new `option` around `e`, a new class, or `T` | *plain*(what is inside) |
| `a + b` and so on; `-a` | | *arith*(op, operands, result) |
| `a < b`, `a == b` and so on | the result with `bool` | *compare*(op, a, b) |
| `f(..)` | | *call*(f, arguments, result); *value*(result), unless it stands after `do` or is a whole lambda |
| `to<T>(e)` | the result with `T`. If `e` is an exact number, `e` with `T` too | otherwise *convert*(e, T) |

**When a question is answered.** An operand is *settled* if its class has a type or holds a number.

| Question | Waits until | Answer |
|---|---|---|
| *arith* | all operands are settled | two different known types: *two types*, here. Else join operands and result. Then it waits for the type, which must be a number type: for `/` a fraction, for `div` and `%` a whole one |
| *compare* | the same | an `option` and something else: join what is inside with the other one. Else as *arith*. A number type; for `==` and `!=` also `bool` and `option` |
| *whole*, *plain*, *print*, *value* | the type is known | must be a whole number type; a number type or `bool`; the same; not `void` |
| *convert* | both types are known | both must be number types |
| *call* of a function of the own group | at once | join with the classes of the header |
| *call* of any other function | at once | a fresh copy of its summary: join parameters and result, add its open questions |
| *call* of a value | the type is known | as above for a function; for a lambda, its body is read once more with these types. A number, or any other type, cannot be called |

- **The shape** of a call is the called thing and the functions among its values, with what those copy. Every other type counts as a dot, known or not. Which calls a body makes does not depend on the types of its numbers. So the
  shapes and the calls between them are a fixed graph, whatever the types turn out to be.
- **Recursion** (section 5) is a call with the shape of the body it stands in, or a call that lies in a circle of this graph and has the called thing among its own values. In a circle without such a call every call is recursion.
  As long as a type in its values, or in those of the body, is not finished, the question waits. It HOLDS (below) the numbers of its result, and those of its values only if a parameter still has a part in them. Types that the
  header of the called thing has count at once. With the same types it has the result of the body. Else it takes the result that it has by itself.
- **Every other call of a value waits** until nothing else can be answered, or until its types are finished. Then it is *looked up*: the called body is solved by itself, once for each set of types, with the parts that are still open
  left open. The caller gets a copy: the types, the numbers that a use may decide, and the open questions.
- **A ring** is all calls with finished types that lead back to each other. Its members have one set of types each, like functions that call each other. Each member is solved with itself as the start and the bodies of the
  ring in place, so it does not matter where the ring was entered. This needs all calls between them; if one is found later, the ring is solved again.
- The body is read in place of the call only if the copy cannot say all, or to show an error where it stands.
- **A type name `<T>`** counts as settled for *arith*. In a *compare* it is an error beside a real type, an `option` of one, or another name; beside a number or an open type it waits. Joining it with a real type or with another name of its function is an error, at the operator or at the place that brought the type. The
  second pass has real types and does not know this rule.
- **A refusal waits** until no other question can be answered. So it speaks of finished types, and one mistake gives one error.

**The groups.** A group is a function, or several that call each other. A member with a whole header (section 5) is taken out: others see its header only, and it is checked by itself. What is
left falls into smaller groups. They are taken callees first.

**The run**, for one group:

```
join what the text says; written type names <T> are open types that count as parameters
repeat
  apply all joins
  for every open question, in the same frozen state: note its answer if it can be given
  if there are answers that are no refusals:  apply them all together; continue
  if there are refusals:                      apply them all together; continue
  if calls wait for their types only:         look them up as they are; continue
  if an arith or an order (<) still waits:    join its operands, and the result of an arith, for all of them; continue
  if questions are equal:                     keep one of each; continue
  numbers := classes that hold a number, have no type, and are not HELD
  if there are none, and no part of the header is open:  numbers := also the HELD ones
  if there are numbers:  give each its default type, all together; continue
  stop
```

- **HELD**: the class is linked to a parameter's type or to a `<T>`, directly or through open questions; or it stands in an open *compare* with an operand that is not settled, or in an open *call*; for recursion see above.
- **Default**: `int` if no number in the class has a point, all are whole and no open `/` divides them, else `float`. If one of the numbers does not fit, that is an error.
- **Equal questions** have the same kind and the same classes. A number that stands only in this question counts by its value.
- **At the end**, assume that a use decides the parameters. A question whose operands can then be settled can be answered, and everything in it counts as decided, and so on. What is never
  decided this way is the error *nothing decides*. That includes a `<T>` of a called function.
- **The summary** of a function is: the types of the group's header, the questions that share an open class with this function's own header, step by step, and the numbers held by open classes. These
  questions are the **requirements**, and for a named type each such number that no question shows: `T1 holds 300`. A function with an error has the summary of its written types, and its callers get no second error.

**Broken classes.** The two types are not joined further. One error names all places that brought a type. Questions about that class are dropped, and errors about it too. A type that contains itself is
an error as well.

**Instances.** They start at `main` and at every function without open types. For given types of the whole group's header, or of what a lambda copies and gets, the body is checked again with these as
known. The result is a tree in which each place has one real type. This tree is all that the generator, the interpreter and the view get.
**Two uses share an instance only if all of these are equal**, also a type that only the result decides. An error found here is shown at every call in a function without open types that leads to it.

**Limits**, in counts and never in time. They are chosen, not measured. Reaching one is an error, never a partial result.

| Limit | Error |
|---|---|
| 256 types inside each other in the values of a call; 100 calls that lead to each other in a ring | *endless*, at the call outside that leads there |
| 64 instances of functions with a whole header inside each other | *endless*, at the call that starts it |
| 10,000 different calls that are looked up in a program, or 400,000 steps for them; 10,000 instances | *limit*, at `main` |
| 100,000 looks at questions and 200,000 classes in one group | *limit*, at the function |

- **The first line is a fact about the call**: the types it leads to, not the way there. So neither the order of functions and lines nor what was looked up before has a part in it. Calls that never
  end have to build ever deeper types or come back to themselves, because a program has finitely many functions and lambdas. A chain of 250 lambdas that each call the one before is accepted, in any order.
- **A step** is one look at a question. What is kept of a solved call counts too, one step for 100 places, because the ways to them get long in deep calls and fill the memory.
- The numbers of calls and steps are counted once for each different call. **Where a program breaks two limits, the order can still decide which of the two errors it gets.** Close to the 400,000 steps, rings can cost more or less work depending on
  where they were entered. Refusing the slowest program that is known takes 26 seconds. The largest accepted programs that were tried need about 210,000.
- A question is looked at again only if one of its types has changed, so a function of 5,000 lines that depend on each other needs 20,000 looks [built]. A text may have 50 expressions or blocks inside each other, and the tree of
  an expression 250 levels; in `a + b + c` each operator is one level. C++ compilers have such limits too, and a page in a browser has less room for calls than Node: with 1,000 levels, the earlier limit, the checker crashed there.

### 11.5 What it computes

| Operation | Result |
|---|---|
| whole `+ - *`, prefix `-` | wraps in the type |
| whole `div` | towards zero; by zero stops the program; the smallest value by -1 wraps to itself |
| whole `%` | the rest of `div`; sign of the left operand; by zero stops the program; by -1 gives 0 |
| `f32`, `f64`: `+ - * /`, prefix `-` | IEEE 754, nearest, ties to even, each step in its own type. `/` by zero gives infinity or not-a-number. `div` and `%` do not exist |
| `to`: whole to whole | the low bits |
| `to`: whole to fraction, `f64` to `f32` | nearest, ties to even; too large gives infinity |
| `to`: fraction to whole | towards zero, then the nearest end of the range; not-a-number gives 0 |
| `for i in a .. b` | `a` and `b` are computed once, `a` first; `i` runs from `a` to before `b` |

`print` writes a whole number in decimal, a fraction with the fewest digits that read back as the same value of its type (`2.5`, `1e-7`, `-0`, `inf`, `nan`), and `true` or `false`.

"Stops the program" is an exit with a message and the atto line. A program that never ends, or that nests calls too deep for the machine, is not detected. **But it never goes on behind the endless part.**
The interpreter has its own limit for nested calls, above 100,000 in a simple case, and then says that it gave up.

### 11.6 The C++

One namespace per unit, declarations first, then one function per instance. Only these forms are printed:

| Danger in C++ | Printed |
|---|---|
| C++ chooses a type, or a function by its arguments | every type written; one unique name per instance, called as `::atto_unit_demo::same_i1(..)`. System headers define `u_int` and others, so a short `u_` in front of the unit is not enough |
| a name of atto is a word, a macro or a library name of C++ | endings: `x_v` for a name, `_i1` for an instance of a function, `_c1` of a lambda, `_t1` for a struct |
| small numbers widen, signed overflow is undefined | `atto::add sub mul div rem`, which take two values of exactly one type |
| undefined conversion from fraction to whole | `atto::to_int<T>(x)`; all others `static_cast` |
| order of operands is open | if a later operand has an effect, the earlier ones that have one get a name first, left to right |
| g++ 15 takes a converted whole number for something that is never -0 and rewrites the expression: `0.0 - static_cast<double>(i)` gives -0 for `i = 0`, also at `-O0` | steps on fractions are calls too: `atto::sub(a, b)`. Then the compiler does not see both at once |
| two float steps fused into one | contraction switched off by pragma for Clang. **g++ needs `-ffp-contract=off` on the command line**, and the header cannot check that; fast-math is refused |
| an `option` compared through a conversion | `atto::equal`, which takes `option<T>` and exactly `T` |
| constants rounded by C++ | printed exactly for their type |
| C++ may assume that a loop ends, and goes on behind an endless one | `atto::turn()` in every `while` and in every function that can call itself. It reads a volatile byte, which counts as an effect |
| compilers limit how deep parentheses and blocks go: Clang 256 | a part 40 levels deep gets a name; an `if` with many arms is flat |
| lambda | a struct with the copies, and one function per instance |

```cpp
bool same_i1(float x_v)                      { return (x_v == 3.0f); }
bool same_i2(atto::option<std::int32_t> x_v) { return atto::equal(x_v, 3); }
bool same_i3(std::int32_t x_v)               { return (x_v == 3); }

struct main_l4_t1 {};                        // the lambda at place 4 of main: ${ $0 + $0 }
float        main_l4_c1(main_l4_t1 self, float p0)        { return atto::add(p0, p0); }
std::int32_t main_l4_c2(main_l4_t1 self, std::int32_t p0) { return atto::add(p0, p0); }
```

*Has an effect*: calls `print`, can stop the program (`div` or `%` by anything but a written number that is not 0), may not end (it has a `while` or calls itself), or calls something that does. `&&`, `||` and `?:` stay, or become an `if` when an arm needs a name first.
A second, slower *check build* wraps every expression so that it does not compile if C++ sees another type than atto.

### 11.7 The tools and what they give

`check`, `run` (interpreter), `build`, `fmt`, `show`, `changes`. The same functions are a library, `atto2/core/src/index.ts`: `parse`, `check`, `report`, `format`, `changes`, `run`, `program`, with their types. It needs nothing of Node
and nothing of a browser, so it runs in a page and in a worker [built, tried in Chromium].

`check --json`, or `report` in the library, has all facts for the view, for agents and for editors. Shortened, with an error from another program:

```json
{"version": 1, "unit": "demo", "stopped": false, "main": {"node": "main#0", "id": "i1"},
 "functions": [{"name": "same", "node": "same#0", "line": 4, "column": 1, "ok": true, "params": [{"name": "x", "node": "same#1", "type": "T1"}], "result": "bool",
   "open": [{"name": "T1", "fits": "number or option"}],
   "lines": [{"node": "same#2", "line": 5, "column": 3, "kind": "return", "text": "return x == 3",
     "values": [{"node": "same#3", "kind": "binary", "label": "==", "from": 7, "to": 13, "of": [
       {"node": "same#4", "kind": "name", "label": "x", "from": 7, "to": 8, "of": [], "ref": "same#1"},
       {"node": "same#5", "kind": "number", "label": "3", "from": 12, "to": 13, "of": [], "exact": "3"}]}]}],
   "wires": [{"from": "same#1", "to": "same#4", "kind": "value"}],
   "needs": [{"text": "T1 == 3", "node": "same#3", "line": 5, "column": 10, "trail": [], "ports": ["same#1"]}],
   "places": [{"node": "same#1", "name": "x", "type": "T1", "line": 4, "column": 9}],
   "conversions": [],
   "instances": [{"id": "i2", "args": ["int"], "result": "bool", "places": [{"node": "same#1", "name": "x", "type": "int"}], "conversions": [],
     "calls": [], "callers": [{"node": "main#4", "in": {"node": "main#0", "id": "i1"}}]}]}],
 "lambdas": [],
 "errors": [{"code": "no-fit", "text": "0.5 does not fit in int", "node": "tune#4", "line": 5, "column": 14,
   "trail": [{"node": "main#3", "line": 12, "column": 11}], "causes": [{"node": "main#1", "line": 11, "column": 3}]}]}
```

| Field | Holds |
|---|---|
| `lines` | the function as a tree of statements. A line inside an `if`, `while` or `for` names its `parent`, and for an `if` which `arm`; the `else` is the last of its `arms`. A frame says what it `reads` from outside and which `var`s it `changes` |
| `values` of a line | its expressions as trees. `from` and `to` are the place in the `text` of the line, `label` what is written there, `ref` what a name stands for, `exact` the value of plain numbers |
| `places` | the type of each expression and name, by its node. In a function: with everything open. In an instance: the real types of this use. The trees hold no types, so one drawing serves all uses. A number that nothing has decided yet shows its value, such as `3`; `?` means not known. Where two types met by mistake it is the type that is written there, or else both, `float or int?` |
| `wires` | from a declaration to each reader (`value`), from an assignment to its `var` (`assign`), back again if it also reads it, as `+=` does (`update`), and from a function to where it is named (`function`) |
| `conversions` | each `to<T>` with both types, and `loses`: whether some value would change. It is left out where an open type decides that |
| `open` | the types that are open, and in a few words what fits: *any type*, *number*, *whole number*, *fraction*, *number or option*, *function*. That is a summary and can be too wide; `needs` is exact but for the two gaps of 11.9 |
| `needs` | what the body asks. `ports`: the parameters it speaks of, and the function itself for its result. `trail`: the way of calls to the place that asks |
| `instances` | one for each use with other types. `calls` leads to the function or lambda and the instance behind each call: that is what zooming in opens. `callers` is the way back |
| `lambdas` | the same as for a function, with the function it stands in and what it copies; also for a lambda that nobody calls |
| `errors` | `trail` is the way of calls to the place; `causes` are the places that brought the types, and `meets`, if it is another place than the error's own, the line or call at which they come together. Codes: `syntax name two-types no-fit not-possible undecided no-return endless limit` |

- **There is a report for every text.** A line that cannot be read stays as a line of the kind `bad`, with its text, and what stands below it is read. If it declares a name, the name exists. The other lines keep their types, and the other functions
  are not touched [built; tested with random edits, 13.2].
- **A check can have a time limit**: `check(unit, {milliseconds: 200})`. If the time is over, `stopped` is true and the report has what was finished, with `?` for the rest. It has no error for that, and such a program cannot be run or built. This is for a view that
  checks at each key. **Whether a program is right never depends on time:** without this limit only the counts of 11.4 end a check.
- A need says what a call gives if something else speaks of it: `T1(T3) gives T4; T2(T3) gives T4`. A lambda's type is `lambda main#7`, so two uses with two lambdas look different.
- **A node** is the name of its function and its number in the text of that function, so it does not depend on the order of the functions. It changes when a line is put in before it; for a name that stays, a person or
  tool writes an `@` id.

**What an edit changed.** `changes(before, after)` compares two reports and lists each type that is another one now: at a parameter, a result, a name or a value, and the uses of a function where old types are gone and new ones came. It is
the list that decision 2 asks for, `design.md` 12. Since nodes move, it finds the same line by its text, and an edited line by the name that it declares. Three things are no change: another number of an open type, a new use beside the old ones, and a
type that was not known before. A number that each use decides is a change if a use gives it another type than before: `int` before, `u8` now. A function that has a `bad` line on one side is left out, so a view compares with the last text that could be read. A function with a new name counts as a new function.

### 11.8 Worked examples: these are its first tests

All are tests of `atto2/core` and give these results there [built].

| Program | Must give |
|---|---|
| `same(5)`, `same(2.0)`, `same(maybe)`, `same(nothing)` with `let option<int> maybe = some(3)` and `let option<int> nothing = none` | `int`, `float` and `option<int>`; false, false, true, false |
| `both(twice, 4, 1.25)`; `scale(3)` with `let float k = 0.5`, `let scale = ${ $0 * k }` | 8 and 2.5; 1.5 |
| `average(10.0, count)`, `average(10, count)` with `let u64 count = 4` | 2.5 and 2.5 |
| `total(20)`, and `total(a)` with `let u8 a = 20` | 2470; 166, because it wraps in `u8` |
| `fact(5)`, `fact(b)` with `let u64 b = 20` | 120; 2432902008176640000 |
| `let float a = zero()`, `let b = a + 1` | `b` is a `float` |
| `use(same, 2.5)`, where `use(f, x)` returns `f(x)` | `bool` |
| `let n = 5`, `do byte(n)`, `do real(n)` | accepted: `u8` and `float` |
| `var m = 1`, `let h = m * 200`, `do byte(m)` | `m` and `h` are `u8` |
| `7 / 2`; `bits / 2` with `let bits = 7`, with `var bits = 7`, and as `half(bits)`; `bits div 2` with a `let` | 3.5, four times; 3 |
| `add(1)(2)`, `add(1.5)(2)` with `let add = ${ x -> ${ y -> x + y } }` | 3 and 3.5 |
| `let g = ${ $1 <= 0 ? to<int>($2 + $2) : $0($0, $1 - 1, 300) }`, `g(g, 1, k)` with `let u8 k = 3` | 600 |

```
fn total(n)                        fn fact(n)                 fn T zero<T>()
  var sum = 0                        if n <= 1                  return 0
  for i in 0 .. n                      return 1
    sum += i * i                     return n * fact(n - 1)
  return sum
```

Each is refused with this error; the tests also check the place [built]:

| Must be refused | Error |
|---|---|
| `n * f` with an `int` and a `float`; `n + 0.5` | two types; 0.5 does not fit in `int` |
| `if n` with an `int` | two types: `bool` and `int` |
| `let u8 d = 300`; `let int e = 1/2`; `var f = 3000000000` | does not fit, three times |
| `n / 2` with an `int`; `f div 2` with a `float`; `let int e = 4 / 2` | not possible, twice, each names the other sign; does not fit |
| `var m = 5`, then `let float g = m` and `do byte(m)` | two types, both places named |
| `for i in 0 .. f` with a `float` | not a whole number |
| `let w = ${ $0($0) }`, `let r = w(w)` | nothing decides `r` |
| `fn int deep<T>(T x)` that calls `deep(${ x })` | endless, at the first call |
| the same without the whole header | endless: a type would contain itself |
| a `${ }` that uses a `var` | not possible in the core |
| `fn T lerp<T>(T a, T b, float t)` with `a + (b - a) * t` | two types, at `*` |
| `fn f(g, n)` that calls `f(f, n - 1)` | endless: a type would contain itself |

### 11.9 When the core is finished

| # | Gate | State |
|---|---|---|
| 1 | All of 11.8, with hand-written expected results, and each error at its place | done |
| 2 | **Order:** random programs, 20 shuffles each, no difference in types, requirements or errors | done, 13.2 |
| 3 | **Requirements:** the list and the real check agree for random types, in every case | **done but for two known gaps.** The list and the check never disagree on whether a use is accepted. But for a function with a whole header, and for a lambda that is never called, the use is refused although the list does not say why (13.2 has the count) |
| 4 | **Same results** from the interpreter and from C++ with Clang `-O0` and `-O2`, g++, the sanitizers and wasm, on at least 10,000 accepted random programs. The check build compiles each | done, 13.2 |
| 5 | **Damage:** remove one protection of 11.6 at a time; the test must notice | done for 9 protections; each is noticed by at least one build |
| 6 | Somebody who did not write the rules has tried to break them | **Tried three times, and not closed.** The checks were programs or careful reading and not a person, 13.4. The second found nine faults in the first repairs, the third found the order of lines deciding again in the second. **The third repairs have been checked only by the one who made them.** The gate closes when a check from outside finds no wrong acceptance, no wrong refusal and no dependence on order |

---

## 12. What the import writes down

Import is one way. It happens once, and then the atto file is the source. The importer puts every silent thing of C++ in one of four places: in the text, under a rule of atto, into the
interface of a foreign name, or it refuses and leaves the C++ file foreign. Counts are places outside templates in this repository's `src` [counted].

### In the text

| Silent in C++ | In atto | Places in `src` |
|---|---|--:|
| value converted | `to<int>(v.size())` | 575, without number literals and `nullptr` |
| small numbers widened, then narrowed | `to<u8>(to<int>(a) + to<int>(b))` | 280 |
| object used as its base, text to a class | `to<string>("ms")`, a written constructor | 964, tests such as `if (ptr)` included |
| tests | `n != 0`, `p != none` | in the line above |
| object copied | `copy(s)` | 326 |
| argument that the function may change | `change x` | 438 |
| `std::move` | `take x` | 82 |
| members reached without `this` | `.name` | 2,225 |
| division that cuts off | `div` for `/` between whole numbers, also between constants: C++'s `1 / 2` is `1 div 2` | not counted |
| other arithmetic between two constants | the type is fixed first, `to<int>(a) + b`, so it wraps as in C++ | not counted |
| type of a constant behind `auto` | `let f64 x = 2.0` for `auto x = 2.0` | not counted |
| bit operators; `<<` on a stream | `and or xor shl shr not`; `write(change out, x)` | not counted |
| no first value | `var int x = unset`; reading it is an error where atto sees it | 22 |
| copy, move and destroy that C++ writes itself | `has copy move destroy` in the type | 106 types |

**Two operands of one type that C++ widens only to compare them** get no mark, as `s[i] >= '0'` with two `char`: the result is the same without it. Written out, one ordinary function for reading numbers
had eight conversions that say nothing. Everything else is written.

A type that the C++ writes stays written. `auto` becomes no type. **Requirements are not written**: atto finds them in the body. Only a C++ concept becomes `needs .., ..`.

### Under a rule of atto, nothing in the text

A number in a `size_t` place (1,034), types of `auto`, destruction at the end of block or line, operators found through their type, default arguments of atto functions, virtual calls. Left-to-right order needs
nothing where the C++ leaves it open: the import then **chooses**, and lists the place. There are 10 such places in `src` where one part changes something.

### Examples

```
int m = v.size();                            let int m = to<int>(v.size())
unsigned char f(unsigned char a,             fn u8 f(u8 a, u8 b)
                unsigned char b)               return to<u8>(to<int>(a) + to<int>(b))
bool f(int a, unsigned b) { return a < b; }  return to<u32>(a) < b         the surprise of C++ is now visible
std::sort(v.begin(), v.end(),                do sort(change v, ${ $0.id < $1.id })
  [](const auto& a, const auto& b)
  { return a.id < b.id; });
```

Thirteen small functions were written both ways, plain and with everything explicit. Both printed the same with Clang and g++. The machine code was the same or differed only in names, but for one
function: naming a temporary cost three extra stores [ran].

### Templates

| Template by what its body needs [counted] | Ordinary code (189) | Template-heavy libraries (2,764) | In atto |
|---|--:|--:|---|
| plain abilities, or none | 93% | 66% | generic function |
| types that belong to a type, lists of types | 6% | 17% | generic, after section 9 is built |
| decides by type | 1% | 17% | `when`, where "does this compile?" can be said as an ability; else foreign |

**This says what a body needs, and not that one atto function can keep its meaning.** Where a template converts depends on the types of each use, and an atto function has its conversions in the text. The usual
`T lerp(T a, T b, float t) { return (T)(a + (b - a) * t); }` converts to `float` and back for an `int`, and to `double` for a `double`. Tried in the core: with `to<float>` in the text a
`f64` of 0.1 comes back as 0.10000000149011612.

| Of the places in templates that were used with several types [counted] | Ordinary code | Template-heavy libraries |
|---|--:|--:|
| convert in some uses and not, or otherwise, in others | 6 of 82 | 1,436 of 4,354 (33%) |
| call another function in different uses | 4 of 288 | 1,055 of 10,809 (10%) |

So the rule is: **a template becomes one generic function only if all its uses convert at the same places and call the same functions. Otherwise the importer writes one plain function for each use**, and lists them; a
person can join them later. How many templates that leaves generic was not counted, so the 93% must not be read as "93% are imported as generic functions".

93% is an upper bound also for the needs: unusual forms were not recognised. What the import lists for a template comes from its body, not from the uses it saw; otherwise a generic function would be as narrow as today's callers.

### What does not survive

- **The way back.** Generated C++ does not look like the C++ that was imported, and an edit of it cannot be carried back. If the C++ changes at its origin, import it again and merge the two atto files.
- Headers as files, macros as ideas (constants survive), `#if` branches that were not active, code that looks at its own line numbers.
- Undefined behaviour gets the defined result of section 7. That can differ from what one compiler happened to do.

## 13. What the tests showed, and what they did not

### 13.1 What building the core showed to be wrong

1. **The core could not do the agreed example.** `same` was agreed for an `int`, a `float` and an optional `int`, and the core had no option. It has one now, as small as possible: `some`, `none`, `==`, `!=`. How
   to take a value out belongs to step 3.
2. **"Its own group" was not carried along.** A lambda that calls `fact` inside `fact`, given to another function, met a fresh copy of `fact` there and could get other types. Now the lambda holds the types of
   the group. An instance also has to know the types of the whole group, not only its own parameters. Together this closed the gap of the toy, 59 disagreements in 246,190: now none.
3. **Fully open operators make the list of needs explode.** If `x * 3` may have another type than `x`, then `x`, `x * 3` and `x * 3 + y` are three open types, and each level of calls multiplies them. A made-up program of
   100 small functions was not checked after 30 seconds. With "one type in, the same type out" it takes 0.04 seconds, and no function there needs more than 3 things. The lists are also what a person expects: `fact` needs `T1 <= 1; T1 * T1; T1 - 1`
   and gives `T1`. The price is in section 4.
4. **A written result alone is not enough** for a function that calls itself with other types: a parameter without a type would still have to be found from the body. It takes the whole header. Such needs do not travel.
5. **"Shares an open class" is too weak for *nothing decides*.** It accepted functions that no use can ever satisfy, such as `to<T>(e)` with an `e` that nothing decides.
6. **A lambda that calls itself through a parameter never ended.** At each level its arguments were not yet known to be the same. The first repair, to let the question wait, was not enough; 13.4 has the rest.
7. **Errors came in heaps.** A refusal given too early speaks of half-known types, and then its victims complain too. Now refusals come last, and dropped questions silence what they touched.
8. **Small ones.** `3.4028235e38`, the usual way to write the largest `f32`, was refused, because it lies a little above it. A function that never ends has an effect too. A `<T>` that nothing decides had no error.
   A lambda that nobody calls was not checked at all.
9. **C++ operators on fractions are not safe either.** The design printed `(a - b)`. g++ 15 gives a zero with the wrong sign when an operand is a converted whole number. The random programs met this only
   after several thousand, first for `-`, then for `+` after `-` had been repaired. Now all steps go through the runtime.

### 13.2 The core, measured [built]

One machine, Node 22.23, Clang 23.1.8, g++ 15.2, Emscripten 7.0.5. Generators and tests are in `atto2/core/tests`; its `README.md` has the commands.

**After division got two signs and the report was rewritten**, all tests ran again with new seeds. These are the runs of the core as it is now:

| Test | Size | Failures |
|---|---|--:|
| same results in the six builds below | 3,419 accepted programs, 153,583 instances, 78,208 lines of output | 0 |
| each of the nine protections taken out | 352 accepted programs each | each is noticed by at least one build |
| order | 2,750 programs, 20 shuffles each | 0 |
| needs; also that the short words in `open` never leave out a type that is accepted | 13,800 uses | 0 disagreements; 1,556 refusals that the list does not explain, the two known gaps |
| search; damage; loosen; passes; rings | 20,000; 16,824; 6,000; 2,500; 2,000 programs | 0 |
| **moves**: a sum with its numbers written, in a `let`, in a `var` and in a function | 20,000 sums, 143,066 results | 0; 16,934 moves are refused with an error |
| **typing**: a random edit, 5,925 of 8,400 cannot be read. There is a report, its parts fit together, functions that have no part in it keep their types; and a note that is put in is no change | 8,400 edits, 24,691 functions beside them | 0 |
| fractions printed and converted | 187,808 values | 0 |
| against the core before: programs without division, same types, errors and output | 6,000 programs, 3,081 accepted | 0 in what is accepted. 33 refused ones with a sum such as `1 % 0` show less: that sum gives one error now and not two |

**The core before that**, with one sign for division:

| Test | Size | Failures |
|---|---|--:|
| **same results**: interpreter against Clang `-O0` with the check build, Clang `-O2`, Clang sanitizers, g++ `-O0` with the check build, g++ `-O2`, wasm | 11,594 accepted programs, 532,378 instances, 274,640 lines of output | 0 |
| types of the accepted programs as meant, and accepted by the verifier | the same programs | 0 |
| [the core before the third repairs] the same with the generator of the second outside check, against Clang and g++ in five builds | 400 programs, correct by construction; all accepted; 18,455 instances | 0 |
| [an older core] the same with the generator of the first outside check | 1,165 typed and 965 open programs | 0 |
| **order**: other order of functions and of steps, same report | 6,600 programs, 20 shuffles each | 0 |
| **rings**: lambdas or functions that get each other; lines swapped, names changed, each use alone, 3 shuffles | 30,000 programs, 4,509 accepted, 69,704 comparisons | 0 |
| the same with the generators of the third check | 36,000 programs, 5,704 accepted | 0 in what is accepted; 1 in the errors shown, 13.4 |
| correct programs of the third check, interpreter against JavaScript | 3,000 programs with `int`, `float` and `bool` | 0 |
| the same with `s16` and lone numbers | 1,500 programs | 104 refused, see below |
| **needs**: the list against the body with real types written in; for a refused number, the text of the list too | 39,882 uses, 2,958 of them in or above functions that call themselves; 1,159 refused for a number | 0 disagreements; 4,437 refusals that the list does not explain: 81 whole headers, 4,356 lambdas never called |
| **search**: the checker against all possible types | 100,000 small programs | 0 |
| **damage**: one thing broken in a correct program; right error, right line, no other function refused | 99,952 programs | 0 |
| **loosen**: a conversion removed | 16,000 programs: 2,126 refused, 13,874 still right | 0 |
| **passes**: a lambda has the same types for its caller as by itself | 25,000 programs, 5,647 accepted, 2.10 million places, and 6.46 million in called lambdas | 0; 1,610 instances were too long to read in place |
| fractions printed and converted, interpreter against Clang and g++ | 187,808 values | 0 |

- Earlier runs did fail, and each failure was repaired and the run repeated with new programs. So the zeros say what is left after repair, not that the rules were right at once.
- `typed` programs are correct by construction, with the types known before the checker runs. `wild` programs are written without looking at types; about 1 in 14 is accepted.
- The search goes through all types from `u8`, `s32`, `f32` and `bool` for up to 4 names in programs without functions. The checker accepted exactly those for which some choice fits, and its choice was one of them.
- The verifier reads finished types only and shares no rule code with the checker. The interpreter gets finished types, so it tests the generator, not the checker.
- 237 more accepted programs ran too long for the interpreter's limit and were left out of the comparison.
- **The 104 refused programs are correct if one reads their numbers as people do.** They have a lone number in recursion beside an `s16`, and by section 5 it is an `int`. Each needs a written type. On another 1,500 such programs the core refuses 106 now, 87 before the third repairs and 141 before the second.
- **The price of the third rule:** against the core before it, of 1,113 random programs that were accepted 7 are refused now, all with lambdas that call each other and a lone number. 7 others are accepted that were refused. The rest print the same.
- **`passes` reads every instance again with all bodies in place**, and compares each type with the instance, also inside called lambdas. Sometimes reading in place is stricter and refuses an instance; that was 1 in 5,582 accepted programs in the run before this one and
  none in this one. Which reading counts is fixed: the one by itself.
- **Which error a program gets when it breaks two limits** can depend on the order of its functions. It is refused in each order.
- **Not shown:** that a program refused by a limit really has no end. A program can have finite types and still need more than 256 levels or 400,000 steps. The chain of 13 functions in section 5 is one.
- **The list of needs can be long.** Checking a use grows with the number of calls. But if `f` is a parameter, each `f(..)` may give another type, and a chain of functions that each call the next one twice with `f` has a
  list that doubles at each level. That lies in the rule "any type that fits"; `show` cuts the list at 12.
- A made-up program of 1,000 functions with 2,001 uses is checked in 0.4 seconds, from nothing, on one machine. One of 5,000 functions takes 2.1 seconds and is then refused, because it has more than 10,000 instances. The third repairs did not change these times. Two signs for division did not change the time either. In another made-up program of 1,000 functions with 2,001 uses, where each function calls the next, a check takes 2.9 seconds, as before; its report takes 0.13 seconds and is 37 MB as JSON, because it has every type of every use.
- **The time limit** of 11.7 was tried with 20 ms on 12,000 random programs: 689 were stopped, the slowest after 33 ms. Checking again only what an edit touches is not built.

### 13.3 Older prototypes

**The generated C++** (a second prototype in TypeScript, with simpler typing: numbers took a type only from beside them, and `2.0` was `f64`) [ran]: 16,962 random programs gave equal results in four native builds and a separate interpreter, 5,089 of
them also as wasm. Without the rule for order, g++ gave 422 wrong lines. Without the rule against fusing, Clang gave another last digit.

A toy checker in Python, with lists, strings, records and cases as well, gave no difference between orders in 20,000 programs and 13 disagreements in 184,826 comparisons, for the reason in 13.1, 2 [ran].

### 13.4 What the outside checks showed to be wrong [built]

One check attacked the core with its own generator and its own C++ as a judge. The other read this design against real C++ code. The first found seven faults, and a limit that crashed the
interpreter. They are repaired and tested. The repairs of the fifth and the seventh had faults of their own, which the second check found:

| Fault | Repair |
|---|---|
| the C++ of long type names did not compile | types are written by one function that knows the short names |
| a whole division by a written 0 inside an unused value stopped the interpreter and not the C++ | it counts as an effect |
| `(c ? print : print)(x)` was no effect | it is |
| **an endless program went on in C++**, because C++ may assume that loops end | `atto::turn()`, 11.6 |
| **the two passes of the checker could disagree** about the type of a number in a lambda that calls itself | the types of its values are decided before the call. This was not enough, see below |
| the list of needs left out calls of parameters | all are listed, as `T1(T3) gives T4` |
| functions of more than about 220 lines that depend on each other reached the limit | a question is looked at again only if its types changed |
| the interpreter crashed on deep calls | more room, and a clean end with status 4 |

**Three more faults were found while repairing**, by the long runs of the new test for the fifth. A lambda that never returns, and whose own result decides its types, was accepted, and then the generator crashed. Now it is the error
*nothing decides*. And a number could wait for a call that waited for the number; the program was accepted with a type left open. Now such numbers get their default last. The test now also checks that no type of an accepted
program is open. Third, a wrong use could give a second error at another line. A function with an error is now solved again without the shortcut that caused it.

**Rules that changed because of the checks**, and not only code: `<T>` stays any type (section 5); lambdas can name their values (section 5); a lambda that calls itself decides types before the call (section 5);
templates are imported as one function per use unless all uses convert alike (section 12). Written down for the first time: sections 8.1 to 8.3, the honest table of section 16, and what still differs between targets
(section 7).

**Not a fault:** a later line decides the type of an earlier number. The core does what section 6 says; it was a question for the owner, who wants it. **Repaired only in part:** the doubling list of needs above.
**Refused on purpose:** `f(f, n - 1)`, section 5. The first rule for lambdas also had a price: about 1 in 6 random programs of that kind that were accepted before were refused then and ask for a conversion.

**A second check attacked the repairs**, again with its own generator. It found nine faults:

| Fault | Repair |
|---|---|
| a function given a lambda in which it is called again was taken for a call of itself, and a correct program was refused | recursion needs the same functions among the values, section 5 |
| a number became an `int` although a waiting call would have made it an `s16`, and a correct program was refused | calls that wait are looked up with their open parts before numbers get defaults |
| checking did not end in practice: two small programs did not end in 40 seconds, and an ordinary `fib` of 36 lambdas ran out of memory after 24 | each different call is solved once; limits on depth, on rings and on work, 11.4 |
| the order of functions decided whether a program was accepted, near the limit of 64 calls | that limit is gone; depth is counted in the types and not on the way |
| `<T>` was still narrowed by `<`, and in lambdas that nobody calls | a *compare* refuses it, and such lambdas know the names. One gap is left, section 5 |
| what the caller read and what ran had different types (`passes`). **Accepted programs printed values that section 5 did not allow**, and **two sections of this file contradicted each other** | one rule, in section 5; 11.4 only says how |
| units with names such as `int` or `long` gave namespaces that system headers use | `atto_unit_`, 11.6 |
| the error for too much depth depended on the order of lines | the same limits |
| one mistake inside recursion gave a second error *endless* | what an error touched is not opened again |

**The old text said that no wrong program came of the disagreement. That was too strong.** The types that ran were consistent, so C++ and the interpreter agreed. But `print` could show another number than section 5 gives, and
no test compared with that rule. So a zero in 13.2 says that a test found nothing of the kind it looks for, and not more.

The price of that rule was measured then: of 721 random programs of lambdas that call themselves which the old core accepted, 19 were refused. The other 702 printed the same.

**A third check attacked the second repairs** in two parts: one with lambdas that get each other, one with correct programs that should be accepted. The rule of the second repair contradicted itself: whether a call was recursion
depended on everything that stood around it, but its result was kept as if it depended on nothing.

| Fault | Repair |
|---|---|
| **the order of two `let` lines** with lambdas that call each other decided whether a program was accepted | recursion depends on the call and on the body it stands in, and on nothing else; calls that lead back to each other are solved as one ring, 11.4 |
| **a second use decided whether the first one was accepted** | the same |
| **other names for the functions** did so too | the same |
| a correct program was refused with *nothing decides*, because a parameter that has nothing to do with it was open | only numbers that are linked to an open parameter wait for a use |
| the same for `f(f, n - 1, a)`, if a value outside waited for another call | recursion that a use can still reach is no error |
| the list of needs left out numbers: `c ? a : 300` needs a type that holds 300 | the list says `T1 holds 300`, and the test of the list now reads its text |
| `<T>` was still narrowed in a lambda inside a lambda that is called | such lambdas are read with what they really copy. A gap through another function is left, section 5 |
| a small program without an end was refused only after 55 seconds | less repeated work, and a limit of 400,000 steps and not 3,000,000 looks: 5 seconds for that program, 26 for the slowest one known. **Better, and still slow** |
| two errors for one mistake; an error that only said that a call has an error; two lambdas that were both called `lambda` | one error; the error in the body is shown; the command names the line and column of each lambda |
| section 5 did not say that a function gives an `int` for a lone number, that a function cannot give back a lambda that calls it, and that a program with very many types is refused | it says so now, with the way around each. The behaviour is as before |

No finding was wrong. The last row was no fault of the core, but a gap in this file.

**Four more faults were found while repairing.** Two by the test `rings`, which is new: it makes programs like those of the third check, swaps lines, changes names, takes each use alone and shuffles the inner order. An error that comes only from the default of
a number was taken for an error of the call. And in a ring the inner order could decide by which way an error was reported, so a refused program could get one more or one less line of errors. Two by the generators of the
checks, run again: one program filled 4 GB of memory and crashed the checker, because the limit counted steps and not what was kept; and a correct refusal was reported as *endless*. All four are repaired.

**What is still open after the third repairs:**

- **Nobody else has looked at them.** Each round so far found faults in the repairs of the round before, so more are likely.
- **An error line can stay hidden.** In 1 of 36,000 ring programs a refused program showed two errors in one order of its lines and four in the other. Each use alone was refused in both orders. So the order did not decide what is accepted, but it decided what was shown.
- `<T>` is not protected in every place, section 5 has the two gaps.
- The list of needs says nothing about lambdas that are never called and about functions with a whole header.
- Refusing a program without an end can take 26 seconds.
- The same text can be accepted as a named function and refused as a lambda, section 5. In the 36,000 ring programs this happened 47 times.

## 14. Libraries

- atto knows *foreign* functions and types by an **interface in atto's own words**. The checker reads only that.
- **How a foreign name is written in C++ stands in a second file**, which only the generator reads. So no `.atto` file contains C++.

```
sdl.atto       foreign type window
               foreign fn option<window> open(string title, int w, int h)
sdl.bind       open = ::SDL_CreateWindow($title.c_str(), $w, $h, 0)

list.atto      foreign type list<T>
                 fn push(change self, take T item)
                 fn T at(self, usize i)      refers to self
```

- **A wrong binding does not compile.** Each C function is bound through a cast that fits only its exact type. All 207 functions of the WebGPU header were bound this way by a script and compiled [ran]; no device was opened.
- What a header does not say has to be added by a person or an agent: who owns a pointer, whether it may be null, what an error looks like.
- **The C++ standard library is neither translated nor copied.** Of the template functions that `src` calls, 194 of 207 do not state what they need from a type, so people have to write it. 100 names cover 92% of
  15,313 calls in all the code bases that were counted; `src` uses 154 [counted].
- A generic atto lambda can be given to a C++ library: it becomes an object with one call operator per used type [ran].
- C++ code outside can call only instances that atto lists: `export same for int, float`.

## 15. In the graph

The file and the graph are one thing: a line is a node, a name used in a line is a wire, the order of lines is the bang line. The view gets its lines, expressions, wires, types, conversions and the instance behind each call from the report of 11.7 [built] and computes none. The list of changed types is built too. Nothing of the view is built here.

**A generic function, open.** What is needed stands at the port. Choosing `int` at the top shows the same drawing with real types; the file does not change.

```
 +- same ------------------------------ used as: int (4)  float (1) -+
 | x : T  >-------[ x == 3 ]-------> bool                            |
 | T: any type with  T == 3          ^ click "T == 3": this lights up |
 +-------------------------------------------------------------------+
```

**Zooming into a use draws the function in place**, with the types of this use. It is the one real function and not a copy; the frame says so. The same function also opens as a **subgraph** in its own tab, where the path
at the top keeps the use: `main > average (float, u64)`.

```
 [ count = 4 ] --u64----.   +- average   T = float ------------------- shared, 2 uses -+
                        '-->| n : u64 --(to float)--> [ sum / . ]--float--> return     |--float--> [ print ]
 [ 10.0 ] ------float------>| sum : T ---------------------^                           |
                            +----------------------------------------------------------+
```

- **A conversion is a bead on the wire**, `(to float)`. Filled if a value can get lost, hollow if not. It is in the file, so it can be selected, moved and deleted. From afar only the filled ones are drawn.
- **A generic lambda on a wire** is drawn once and opens in place. Each port that calls it says with which types.

```
 [ ${ $0 + $0 } ]--twice--> f +- both -------------------+
                              | print(f(x))   f with int   |
 [ 4 ]    --int-----------> x |  !                         |
 [ 1.25 ] --float---------> y | return f(y)   f with float |--float-->
                              +--------------------------+
```

- **A function that calls itself** is not drawn inside itself without end. The inner call is a frame that says `fact, the same use` and leads back to the outer one. If the inner call has other types, as in a lambda that
  calls itself, it can be opened, and its frame shows them.
- **`for` and `while`** are frames like `if`. The variable of a `for` is a port on the left inside edge. A `var` that the body changes has a wire in at the left edge and out at the right one, so that one sees what a round
  hands to the next.
- **An error** is red at the port and at the node that asks, with one dashed line between them.
- **A foreign function** has a double border and no inside.
- **A type that an edit changed** is marked until the person has seen it, 11.7.

A later example, with data and a grab. Not built, and not part of the core:

```
fn float mix(change list<voice> voices, change list<float> delay, usize head)
  var sum = 0
  do drop_if(change voices, $done)
    grab done(change $v) [change sum]
      let r = next(change $v)
      sum += r.s
      return r.done
  let out = sum + delay[head] * 0.7
  delay[head] = out
  return out
```

```
 | sum = 0 : float -------------------+------------------+
 |  !                                 | change           |
 | drop_if(voices, o) <--grab-- +- done (v) -> bool -+   |
 |  !                           | r = next(v)        |   |
 |  !                           |  !                 |   |
 |  !                           | sum += r.s         |   |
 |  !                           |  !                 |   |
 |  !                           | return r.done      |   |
 |  !                           +--------------------+   |
 | out = sum + delay[head] * 0.7  <----------------------+
```

`sum` is a `float` because `r.s` is one.

## 16. "Everything C++20 can do": the price

With an own checker nothing comes for free. Each feature needs rules, checking, generation, import, a drawing and a generator of random programs. **The mapper only had to keep every form of
C++; here every form has to be understood.** Sizes: S, M, L; M is about the mapper, 3,070 lines of C++ without tests. The core, also an M, took 3,200 lines and 1,800 of tests. They are estimates by comparison, not measured.

*Designed*: 1 = built; 2 = rules on paper, sections 8 and 9; 3 = **only an idea, no rules yet**. Step: see `design.md` 7.

| C++20 | In atto | Designed | Step | Size | Hard part |
|---|---|:-:|:-:|:-:|---|
| functions, generic lambdas, conversions, small options | section 11 | 1 | 1 | M | functions that call themselves; long lists of needs |
| records, enums, variants, `switch`, characters, strings, lists, options of anything, several results | 8.1, 8.2 | 2 | 3 | L | copies and moves must be visible, not noisy |
| bit operators and shifts, globals and `static`, loops over collections, text output | 8.2 | 2 | 3 | M | globals: who changes what must be seen through calls |
| shared and weak ownership | `shared`, `weak`, 8.1 | 2 | 4 | S | changes through another owner |
| overloads, operators, concepts | cases, `open`, `needs`, section 9 | 2 | 4 | M | import must name the function that C++ chose. Types that belong to a type, which concepts use all the time, have no form in `needs` yet |
| references, pointers, views | `change`, `take`, `part`, `refers to` | 2 | 4 and 9 | L | C++ says nowhere what a pointer refers to. The import can copy the behaviour, not prove it safe |
| templates on types, specialisation, SFINAE | `when`, functions on types | 2 | 8 | L | a need gets conditions; for some functions the view can only say "checked at each use" |
| packs | lists of types | 3 | 8 | M | no form in a header yet |
| `constexpr`, `consteval` | `const`, run by the interpreter | 3 | 8 | M | the interpreter must cover the whole language |
| classes, inheritance, virtual, destructors | types with `virtual`, `has destroy` | 3 | 9 | L | the exact moment of destruction, also when an error leaves a block; casts downwards |
| exceptions | `try`, `catch`, `throw` | 3 | 9 | M | together with destruction |
| coroutines | functions with `yield` and `await` | 3 | 9 | L | no header form, no type of the result, and no rule for who goes on, on which thread, or for waiting on a foreign type. Only the generated C++ was tried, one form written by hand [ran] |
| threads, atomics | foreign types, C++'s own memory rules | 3 | 9 | S | atto takes these rules over; it does not check races |
| modules, programs of several units | units and interfaces | 3 | 5 | S | |
| layout, unions, bit-fields | records with fixed layout | 3 | 9 | M | differs by target |

**What probably stays foreign for good**

- the insides of the standard library and of template libraries: expression templates, tricks that ask "does this compile?", their own reflection
- inline assembly, compiler built-ins, C functions with any number of arguments such as `printf`
- code that depends on the layout of memory through casts; 98 such casts in seven ordinary code bases, none in `src` [counted]
- macros that build code

So "complete" can mean: *what one can write in C++20, one can write in atto, and ordinary C++ can be imported.* It cannot mean that every C++ file becomes atto.

## 17. Where the proposals disagreed

This design joins three proposals. These were the contradictions.

| Question | Choice | Because |
|---|---|---|
| Does `<T>` stay open if the body fixes it? | yes, else an error | otherwise the header says one thing and the function does another |
| A lambda that calls itself: one set of types, as in a function? | no, each call its own | "each use decides"; and both passes of the checker then find the same types |
| `2.0` alone: `f32` or `f64`? | `float`, that is `f32` | it is what was agreed for `same(2.0)`. The importer writes `f64` for C++'s `2.0`. Today a plain `3.14` is an `f64` |
| Do types travel backwards to a number? | yes, inside a function | today's atto does it, and exact wires make it safe. The other proposal gave numbers a type only from their neighbour |
| May a conversion leave its target open? | no | 4, and a fault that it caused |
| Signed overflow: wrap, or not allowed? | wraps | same result on every target; the generated helpers were already tested |
| Requirements in the file? | no; only at foreign interfaces and as a wish of a person | a stored list becomes wrong |
| Order of parts with effects: separate lines, or a rule? | a rule, left to right | fewer lines, and the same for hand-written atto |
| Must a function that calls itself write its result? | no. Its whole header, if it calls itself with other types | the gate of 11.9 holds without it |
| May `x * 3` have another type than `x`? | no | 13.1, 3 |
| C++ of a library: in the interface or beside it? | beside it | no C++ in an atto file |
| `if constexpr`-like choice, cases, `needs` in the core? | no | the core stays at what was agreed |
