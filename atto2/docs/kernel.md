# The kernel: C++ line by line

**This is not the atto language.** That one is defined in `language.md`; its text is not C++, and its files begin with `atto core`. A kernel file ends in `.kernel` and begins with `atto kernel 2`; the program is `atto-kernel`. The kernel is
the form in which the importer reads C++, and the form on which its tests run. It maps 1:1 to C++; atto does not. Where this file speaks of a *surface* or of `put`
(1.3, 1.5, 1.6, 12.3), it means parts of an older design that are given up; the rules there still describe what the program does.

The kernel is C++20 written one construct per line. This file defines it completely: the file, every line kind, what
the importer (C++ to kernel) must produce and what the generator (kernel to C++) must print.

**State.** Implemented in `atto2/mapper`: import, generate, format, check. The measured results are in section 13 and in
`mapper/RESULTS.md`. Every vector of section 15 is run as a test. Ids (1.5) are read and printed; carrying them over an edit is not
built. An independent check found three gaps in sections 6, 8 and 12.2; they are closed here.

Words used: *token* = a C++ preprocessing token as Clang's raw lexer gives it, digraphs included; comments are not
tokens. *Frame* = a line that can have children. *Statement line* = a line whose C++ is one statement.

## 1. The file

### 1.1 Physical form

```
file   = "atto kernel 2" LF "unit " path LF LF { line | blank }
line   = indent kind [flag] ["@" id] [" " text] LF { indent cont LF }
indent = two spaces per level
flag   = "~" | "+" | "," | "<"
cont   = "| " more-text  |  "|=" bytes
blank  = LF
```

- UTF-8, LF line ends, one LF at the end. The importer removes a byte order mark and turns CR LF into LF before it does
  anything else.
- `path` is the C++ file, relative to the project. There is one unit per C++ file.
- A line is recognised by `^( *)([a-z_]+)([~+,<]?)(@[0-9a-z]+)?(?: (.*))?$`. Anything else is an error. No C++ needs to
  be read for this.
- Text starts after one space and runs to the end of the line. Do not strip spaces at its end: they can be bytes of a
  raw string.

### 1.2 Continuations

Text can hold line ends. There are two kinds, and the difference matters:

| Written | Meaning | Importer writes it for | Generator prints |
|---|---|---|---|
| `\| ` | white space between two tokens | a line end between tokens; blanks around it are dropped | LF, the line's own indent, four spaces |
| `\|=` | the bytes after `\|=` follow a real line end | a line end inside a raw string or a block comment, and every line end in `raw` and `off` | LF, then exactly those bytes |

In `pp` and `include` text, `| ` stands for a line splice (section 7).

### 1.3 White space inside text

- White space between two tokens on one source line is kept as it is, with tabs turned into spaces.
- Two texts are **equal by tokens** if they differ only in white space between tokens and in `| ` line ends. `atto-kernel fmt`
  never changes text. `put` treats a line whose text is equal by tokens as unchanged, so an external formatter does not
  disturb the atto file.

### 1.4 Blank lines

One blank line in atto is one blank line in C++. The importer writes one before a line if the C++ has at least one empty
line between the previous token, comment or directive and this line's first one. It writes none before the first child
of a frame, and none before `note<`, `lam`, `tail`, `else`, `elif` or `catch`. Several blank lines become one.

### 1.5 Ids

`@` and the id stand directly after the kind and flag: `let@k3f9 float x = 1`, `if~@p02a (x)`. An id is 4 or more
characters of `0-9a-z`, random, unique in the unit and never used again. It is written only on lines that something
outside the file points at. `gen` ignores ids, so they are not part of L1 and L2; `put` carries them.

They are **not** at the end of a line: a comment, a directive or a raw string may end in ` @k3f9` itself.

### 1.6 The `$` character

In every text except `note`, `pp`, `include`, `raw` and `off`, a `$` inside an *identifier token* is written `$$`:
`f$x` becomes `f$$x`. Strings and comments are not touched. A single `$` therefore always belongs to the surface.

## 2. The rule for text

1. Text is C++, verbatim, from the construct's first token to its last. The parentheses of `if (x)` are part of it.
2. **If the kind word is itself the C++ keyword, the generator prints it and text starts after it.** These kinds are
   `return co_return break continue goto if for while switch case default try catch else`, and also `elif` (prints
   `else if`), `repeat` (prints `do`) and `include` (prints `#include`).
3. Every other kind word is only a label. Text is the whole construct: `decl static_assert(x)`, `ns namespace a`,
   `type struct s`. `do` is such a label. It is not the C++ `do` loop, which is `repeat`.
4. The generator adds only these tokens: the keyword of rule 2, `{` and `}`, `;`, `:` and the comma between
   enumerators. Nothing else, ever.
5. **Text begins and ends with a token, not with a comment.** Section 6 says where the comments go. The only exception:
   text after a printed keyword may begin with a comment, `return /* why */ x`.
6. A `//` comment inside a text is always followed by a continuation.

## 3. Line kinds

"Adds" is what the generator prints around text. `{}` means `{` before the children and `}` after them.

### 3.1 Declarations

| Kind | Text | Adds | Children | Flags |
|---|---|---|---|---|
| `var` | variables at namespace scope; data members, bit-fields, static members | `;` | `lam` | |
| `let` | variables declared by a statement, structured bindings included | `;` | `lam` | |
| `use` | `using ...`, `using namespace ...`, `using enum ...`, alias and alias template, `typedef`, namespace alias, inheriting constructor | `;` | | |
| `decl` | every other declaration without a body: functions, `= default`, `= delete`, `= 0`, forward classes and enums, `concept`, `static_assert`, `friend`, deduction guide, explicit instantiation, `extern template` | `;` | `lam` | |
| `fn` | the head of a function with a body, up to `{`. Includes `template <..>`, attributes, `requires`, and constructor initialisers | `{}` | `lam`, statements | |
| `type` | the head of a class, struct, union **or enum** definition, up to `{`; `typedef` or `static` in front if present | `{}` `;` | members, or `val` | `,` |
| `tail` | declarators between `}` and `;` of the `type` directly before it | | | |
| `val` | one enumerator, with attributes and value, without its comma | `,` see 3.4 | | |
| `access` | `public`, `private`, `protected` (or Qt's `public slots`), without the colon | `:` | | |
| `ns` | head of a braced namespace, `extern "C"` or `export`, up to `{` | `{}` | declarations | |
| `mod` | `module`, `export module a.b:p`, `module :private`, `import x`, `export import x` | `;` | | |

- Several declarators are one line: `var int a, *b`.
- `namespace a::b {` is one `ns`. Nested written blocks are nested `ns` lines.
- Unbraced `extern "C" f` and `export f` are prefixes: the kind follows the declaration, the prefix stays in text.
- A class or enum that is only *mentioned* inside another declaration (`shared_ptr<struct x> p`) makes no line.
- A class template instantiation written as `template struct a<int>;` is a `decl`.

### 3.2 Statements

| Kind | Text | Adds | Children | Flags |
|---|---|---|---|---|
| `do` | an expression statement | `;` | `lam` | |
| `nop` | none | `;` | | |
| `return` `co_return` | the operand, or nothing | keyword, `;` | `lam` | |
| `break` `continue` | none | keyword, `;` | | |
| `goto` | the label, or `*expression` | keyword, `;` | | |
| `label` | the name | `:` | | |
| `case` | the value; `1 ... 5` for a GNU range | keyword, `:` | | |
| `default` | none | keyword, `:` | | |
| `attr` | attributes in front of the next statement | | | |
| `block` | none | `{}` | statements | |
| `if` | `(cond)`, `constexpr (cond)`, `consteval`, `!consteval`, with init statement inside the parentheses | keyword, `{}` | `lam`, statements | `~` |
| `elif` | the same as `if` | `else if`, `{}` | the same | `~` |
| `else` | none | keyword, `{}` | statements | `~` |
| `for` `while` `switch` | from `(` to `)` | keyword, `{}` | `lam`, statements | `~` |
| `repeat` | `while (cond)`, the end of a `do` loop | `do {` children `}` text `;` | `lam`, statements | `~` |
| `try` | none | keyword, `{}` | statements | |
| `catch` | `(declaration)` or `(...)` | keyword, `{}` | statements | |

- A declaration used as a statement has its declaration kind: `let`, `use`, `decl` or `type`.
- `label` and `case` are marker lines. The labelled statement is the next line at the **same** depth, so a jump into a
  loop needs no special form.
- An attribute that belongs to a *declaration* is part of its text: `let [[maybe_unused]] int x = 0`. An attribute in
  front of any other statement, `[[fallthrough]];` included, is an `attr` line before it.
- A GNU statement expression, a requirement body and a class inside an expression stay in text.

### 3.3 Everything else

| Kind | Text | Adds | Flags |
|---|---|---|---|
| `include` | `<name>`, `"name"` or a macro | `#include ` | |
| `pp` | any other directive, from `#` | | |
| `off` | an inactive `#if` region, verbatim | | |
| `note` | one comment with its `//` or `/* */` | | `<` |
| `lam` | none: the body of a lambda, section 8 | | |
| `mac` | a macro call, section 9 | see there | `+` `~` |
| `raw` | exact source, with its own punctuation | | |

### 3.4 Enums

`type` with `val` children. The generator prints a comma after every `val` that is followed by another `val` in the same
enum, and after the last one if and only if the `type` line has the flag `,`.

| C++ | atto |
|---|---|
| `enum class E { A, B, };` | `type, enum class E` / `val A` / `val B` |
| `enum class E { A, B };` | `type enum class E` / `val A` / `val B` |

`pp`, `off`, `note` and `mac` lines can stand between the values. An invocation that supplies whole enumerators and is
not followed by a comma is `mac`; one followed by a comma is `val`.

## 4. Frames and dependents

`else`, `elif`, `catch` and `tail` are *dependents*. They stand at the depth of their partner, directly after its last
child, with no line between.

| Dependent | Allowed after |
|---|---|
| `else`, `elif` | `if`, `elif` |
| `catch` | `try`, `catch`, or an `fn` whose text contains `try` |
| `tail` | `type` |

**Else-if.** If the unbraced body of an `else` is directly an `if`, without attribute, label or directive in between, the
line is `elif`. `else { if (x) .. }` is `else` with a child `if`. The two forms never mix, so tokens decide.

**Function try block.** `try` and the initialisers are part of the `fn` text, the handlers are `catch` lines:

```
fn T3() try : x(1)          |  T3() try : x(1) {
  do g(1)                   |    g(1);
catch (int)                 |  } catch (int) {
  do g(2)                   |    g(2);
                            |  }
```

## 5. Missing braces: `~`

`~` after the kind means: the C++ has no braces here.

1. A `~` line owns any number of `note`, `pp`, `include`, `off`, `attr`, `label`, `case` and `default` lines and then
   **exactly one statement**, with that statement's dependents. Zero or two is an error. `fn`, `ns`, `var`, `val`,
   `access` and `mod` cannot be owned; `let`, `use`, `decl` and `type` can.
2. Without `~`, the body has braces and any number of children, also none.
3. **Braces belong to the head only if they come directly after it.** If anything else stands between, the body is
   unbraced and its statement is a `block`:

| C++ | atto |
|---|---|
| `if (x) { [[likely]] a(); }` | `if (x)` / `attr [[likely]]` / `do a()` |
| `if (x) [[likely]] { a(); }` | `if~ (x)` / `attr [[likely]]` / `block` / `do a()` |
| `if (x) [[likely]] a();` | `if~ (x)` / `attr [[likely]]` / `do a()` |
| `if (x) lab: { a(); }` | `if~ (x)` / `label lab` / `block` / `do a()` |

4. **Dangling else.** An `else` or `elif` after `if~` is an error if the owned statement, followed through further `~`
   lines, ends in an `if` or `elif` without `else`. In C++ the `else` would belong to the inner one.

## 6. Comments

Every comment is kept. A comment **between two tokens of one text** stays in the text. Every other comment is a `note`.

- **`note<`**: the comment starts on the same source line as the end of the token, comment or directive before it. The
  generator puts it after a space at the end of the last line it printed.
- **`note`**: all others. It gets a line of its own.
- After a `note` that starts with `//`, `<` is not possible: the importer writes a plain `note`.

Where the note goes. A comment may cross only punctuation that the generator prints:

| The comment stands | Its line |
|---|---|
| before the first token of an item | before the item, same depth |
| after the last token of a text, before its `;`, `:` or `,` | after that line, same depth |
| between a head and its `{` | first child |
| before a closing `}` | last child |
| after a closing `}` or `};` | after the frame, same depth |
| before `else` or `catch`, after a braced body | first child of the `else`, `elif` or `catch` |
| before `else`, after an unbraced body, on the same source line as its end | last child of that body |
| before the `;` of the statement that ends an unbraced body, no `else` behind it | after the whole construct with the missing braces, at the depth of its outermost head |
| the same, but an `else` follows | last child of the body while the comments can be `note<`; from the first that cannot, all go to the `else` or `elif` |
| between `else` and `{`, or `else` and `if` | first child of the `else` or `elif` |
| between the `}` of a `do` loop and `while` | last child |
| between `)` and `;` of a `do` loop | after the loop |

```
int f(int x) // knee        |  fn int f(int x)
{                           |    note< // knee
  int y = g(x) // why       |    let int y = g(x)
    ;                       |    note< // why
  if (x > 0 // positive     |    if (x > 0 // positive
     ) { return y; }        |    | )
}                           |      return y
```

The order of tokens and comments changes only by these crossings.

The two rows for a `;` under an unbraced head exist because C++ has no token that closes such a body. `if (a) a++ /*c*/ ;` is
printed as `a++; /*c*/`, and there the comment is no longer inside. So it is not inside in atto either:

```
if (a) a++ /*c*/ ;          |  if~ (a)
                            |    do a++
                            |  note< /*c*/
```

## 7. Directives

- **Text** runs from `#` to the last token of the logical line. A comment after that is a `note<`. A comment between
  tokens stays. For `#error` and `#warning` the whole rest of the line is text. After `#include`, `<..>` and `".."` are
  one token.
- `#include` becomes `include`; `#include_next`, `#import` and `#embed` are `pp`.
- **A splice** (backslash and line end) between tokens becomes `| `. The generator prints ` \`, LF, indent and four
  spaces. A splice inside a token is removed. A splice in ordinary code is white space.
- **Conditions.** The configuration Clang was run with decides. Active branches are ordinary lines. A skipped region is
  one `off` line, from its first to its last non-blank character, nested directives included; nothing if it is blank.
  The directives themselves are `pp` lines.
- Directives are lines between items, at the depth of the items around them, and are printed in column 0.
- A directive **inside** the text of a construct makes the smallest enclosing item `raw`.

## 8. Lambdas

A lambda whose body holds real statements becomes lines. Its body in the text is replaced by the marker `{...}`, and the
line gets a child `lam` that holds the body.

```
let auto g = [&](int i) {...}
  lam
    let int j = i * x
    return j
```

- **Which.** A body with no statement, or with exactly one that is a `return`, an expression statement or a whole macro
  call, stays in the text. Every other body is opened. This depends on tokens only, not on layout or length.
- **Order.** Markers and `lam` children correspond in text order. `lam` children come before all other children.
- An opened body is not searched again from outside; its own lines open their own lambdas. An unopened body is searched.
- Lambdas are opened in the text of `var let decl do return co_return fn mac+ if elif for while switch repeat`, which
  includes default arguments and constructor initialisers. They are **not** opened in any other kind: a lambda with
  statements in a `use`, `goto`, `case`, `val`, `type` or `tail` stays in the text and counts as hidden.
- If the source text of an item itself contains the three tokens `{ ... }`, no lambda of that item is opened.

`{...}` is not valid C++ in any place where a lambda body can stand.

## 9. Macros

A macro inside an expression, a type, a condition or a declaration head is ordinary text. Only these cases differ:

| Case | Line |
|---|---|
| one invocation is a whole statement or declaration | `mac CHECK(v);`. Text includes a following `;` if there is one, because some have none: `mac Q_OBJECT` |
| an invocation supplies the head, the source has the braces: `TEST(adds) { .. }`, `FOREACH(x, xs) { .. }` | `mac+ TEST(adds)` with children. Adds `{}` and nothing else |
| the same without braces: `FOREACH(x, xs) f(x);` | `mac~ FOREACH(x, xs)`; rule 5.1 applies |
| an invocation opens or closes a namespace or `extern "C"` | `mac NS_BEGIN` and `mac NS_END`; the lines between are at the **same** depth |
| an invocation that expands to nothing but `_Pragma` | `mac WARN_OFF("-Wall")`, without a `;`; a `;` after it is a `nop`. Clang has no declaration or statement for it, so it is found by the preprocessor. Under a head without braces, the enclosing item is `raw` |
| any other macro that supplies part of a construct, such as a brace or `return` | the smallest enclosing item is `raw` |

- "Head from a macro" means that the function's name, or the `for`, `while`, `if` or `switch` keyword, comes from the
  expansion. `API void f() { }` is an ordinary `fn`.
- The children of `mac+` are found by parsing the expansion. What the macro expands to is never written to the file.
- An invocation that expands to several declarations is one line.
- The kind depends on tokens and on the macro's definition in the pinned configuration.
- An enum may get its keyword from a macro: `MY_ENUM(color) { red, green };` is `type MY_ENUM(color)` with `val` children. If
  the *braces* of a type come from macros, the whole type is `raw`.

## 10. `raw`

The fallback, always correct and never opened. Text is the source from the first to the last token, byte for byte, with
its own `;` and with `|=` for every line end. The importer uses it for:

- an item that a directive or a macro cuts through; only the smallest such item, its neighbours stay lines;
- `asm`;
- a brace, semicolon or keyword that the generator would print and the source spells differently, such as `<%`;
- extensions without a kind (SEH, OpenMP regions, `__label__`);
- anything for which the importer does not find the token it expects.

## 11. Importer

1. Normalise (1.1). Parse with the pinned Clang and the project's flags. **If Clang reports an error, import nothing.**
2. Take from Clang only the *tree of items*, their kinds and offsets, and the skipped regions. Take all text from the
   source tokens.
3. Walk items in source order, writing comments, directives and inactive regions as they come. Declarations that start
   at the same offset are one item. Skip implicit declarations and implicit instantiations.
4. Tokens that belong to no item, such as module lines and explicit instantiations of functions, end at the next `;`
   outside brackets. They are `mod` if they begin with `module` or `import` (after an optional `export`), `decl` if they
   begin with `template`, `extern` or `static_assert`, else `raw`.
5. If an item does not have the expected shape, or its lines break a rule of 12.2, undo it and write it as `raw`. If even
   that is not possible, do the same with its parent.
6. **Check itself**: generate, compare tokens (L1), import the result, compare text (L2). If either fails, report the
   file and write nothing.

## 12. Generator, checks, style

### 12.1 Layout

- Two spaces per depth, for `access`, `case`, `default` and `label` too. Directives in column 0.
- One line per kernel line. `{` ends the head's line. `else`, `elif` and `catch` start their own line after `}`. The end
  of a `do` loop is `} while (..);`. The end of a `type` is `};` or `} tail;`.
- An opened lambda prints `{` in place, its children two levels deeper than the line, then `}` one level deeper and the
  rest of the text.
- An empty text adds no space. The result depends on the kernel text and on nothing else. No formatter is run and no
  LLVM is needed.

### 12.2 `check`

| Check | Needs Clang |
|---|---|
| line grammar, depth grows by at most one, children only under frames, flags only where section 3 lists them | no |
| dependents directly after their partner (4), `~` owns one statement (5.1), no dangling else (5.4) | no |
| the number of `lam` children equals the number of markers | no |
| `val` only under a `type`, and not if the text names a `class`, `struct` or `union` without `enum`. Whether a macro gives an enum only Clang can tell | no |
| ids unique | no |
| **`imp(gen(k)) = k`**: generate, import again, compare. A difference is reported on its line with both readings | yes |

The last one finds text that is legal but means something else. `do T(x)`, where `T` is a type, generates `T(x);`,
which C++ reads as a declaration of `x`: "line 7: written `do T(x)`, C++ reads `let T(x)`". It also finds two statements
in one text, and a wrong kind word. `atto-kernel check --fix` writes C++'s reading.

### 12.3 Formatting the C++ for people

The generated file may be formatted afterwards with the bundled clang-format, on any base style, **if these options are
set**. Otherwise tokens, comments or the order of includes change.

```yaml
SortIncludes: Never
IncludeBlocks: Preserve
SortUsingDeclarations: Never
BreakStringLiterals: false
ReflowComments: Never
FixNamespaceComments: false
InsertBraces: false
RemoveBracesLLVM: false
RemoveParentheses: Leave
RemoveSemicolon: false
InsertTrailingCommas: None
EnumTrailingComma: Leave
QualifierAlignment: Leave
SeparateDefinitionBlocks: Leave
```

A base style that sets another token-changing option, such as `IntegerLiteralSeparator`, must have it off too. L1 is
checked again after formatting, so a wrong option is found and not trusted. Formatting may move a line end across a
comment and so change `note` to `note<`; `put` ignores that difference.

## 13. Counting what stays closed

Every L1 result is published with these numbers, for all files of the corpus and not only for the best ones.

| Number | Definition |
|---|---|
| **raw** | tokens in `raw` lines |
| **hidden** | tokens of statement bodies that stand inside a text. In the text of every line except `raw`, `off`, `note`, `pp` and `include`: each `{..}` group with at least one `;` directly in it, braces included, except the body of a `requires` expression and short lambdas |
| **opaque** | raw + hidden, as a share of all tokens. **This is the number of law L9** |
| short lambda | bodies whose only `;` is their last token; visible as text, listed beside it |
| macro arguments | tokens in `mac` lines; text on the canvas, not opened |
| inactive | tokens in `off` lines, and inactive tokens in `raw` lines |
| #define | tokens of `#define` lines. Code that no graph shows; not opaque by definition, so it is listed |

A new kind that hides a body in its text raises *hidden*. There is no kind for "a construct kept whole" except `raw`.

**Measured with the importer** (Clang 23.1.8). *Accepted* files are those that Clang compiles; the others are not imported.

| Corpus | Accepted | L1 / L2 | Tokens | Opaque | Macro arguments | #define |
|---|--:|--:|--:|--:|--:|--:|
| atto's compiler | 27 | 27 / 27 | 90,142 | 0.00% | 0.00% | 0.00% |
| **atto's own test file**, 444 `TEST(..)` bodies | 1 | 1 / 1 | 39,969 | 0.00% | 36.44% | 0.70% |
| 8 code bases used while the format was made, these two included | 311 | 311 / **310** | 630,619 | 0.05% | 3.99% | 0.36% |
| **11 unseen code bases** | 2,309 | 2,309 / 2,309 | 3,532,954 | **1.13%** | 22.22% | 1.97% |
| all 19 | 2,620 | 2,620 / 2,619 | 4,163,573 | 0.96% | 19.46% | 1.73% |

- The one failure checks its own `__LINE__` (section 14).
- **The average hides single libraries.** {fmt} has 2.57%, or 4.03% without its copy of GoogleTest; the headers of libstdc++ 15 have 3.36%;
  libc++abi has 0.54%, and 2.24% with exceptions switched off. A limit of 2% is met on average only.
- **The laws did not hold on the first run everywhere, and a check found three ordinary forms that no corpus had.** They were repaired. More
  are likely: "every file that Clang accepts" is a goal, not a result.
- Against the throwaway prototype: the 0% of the SPIR-V optimizer was reproduced on the same 261,131 tokens. The 5.1% of libc++abi was
  not: it came from 22 files, the importer ran on 32, and it opens more forms.
- The rules were made while looking at the 8 code bases, so those numbers flatter.
- The largest cause of opaque tokens on unseen code, 0.60%, is a macro that supplies part of a statement, nearly always
  `EXPECT_EQ(a, b) << "text";`. A directive inside a construct is 0.27%, a body inside a macro argument 0.22%.
- 3,000 damaged kernels: 1,283 gave the same lines back, 803 were refused by the line rules, 694 by Clang, 220 were reported with
  C++'s reading, and that reading then held both laws.
- [prototype only] Generated C++, formatted with the options of 12.3 on the LLVM style: 42 of 42 files kept all tokens and gave the
  same lines by tokens. With plain LLVM style, 29 of 39 kept their tokens.

## 14. Limits

- White space is not kept, except inside text and single blank lines. A program that looks at its own layout
  (`__LINE__`, `source_location`, `#line` with a counted number) can change or stop compiling.
- A directive or a brace macro in the middle of a construct, or braces of a type that come from a macro, make that item `raw`. If it is the head of a large function,
  the whole function is closed.
- Only the active configuration has structure.
- Lambdas inside macro arguments, declarator tails, `case` values and enumerators are not opened. They count as hidden.
- A file that Clang rejects is not imported.
- `<%`, `%>` in place of braces are kept, but close the item. `??` trigraphs do not exist in C++20.
- A splice inside a token is removed. A splice inside the marker of a comment (`/`, backslash, line end, `/`) breaks L1.

## 15. Test vectors

Each pair must hold in both directions. `/` separates lines, `>` marks one more level.

| C++ | Kernel |
|---|---|
| `struct {int q;} a /*m*/ ;` | `type struct` / > `var int q` / `tail a` / `note< /*m*/` |
| `typedef enum E { a, b } E;` | `type typedef enum E` / > `val a` / > `val b` / `tail E` |
| `if (x) if (y) f(); else g();` | `if~ (x)` / > `if~ (y)` / >> `do f()` / > `else~` / >> `do g()` |
| `if (x) { if (y) f(); } else g();` | `if (x)` / > `if~ (y)` / >> `do f()` / `else~` / > `do g()` |
| `if (x) f(); else if (y) g();` | `if~ (x)` / > `do f()` / `elif~ (y)` / > `do g()` |
| `if (constexpr int c = 3; c > 2) {}` | `if (constexpr int c = 3; c > 2)` |
| `if constexpr (true) {}` | `if constexpr (true)` |
| `do f(); while (x-- > 0);` | `repeat~ while (x-- > 0)` / > `do f()` |
| `switch (x) case 9: f();` | `switch~ (x)` / > `case 9` / > `do f()` |
| `[[fallthrough]];` | `attr [[fallthrough]]` / `nop` |
| `return /*a*/ x /*b*/ ;` | `return /*a*/ x` / `note< /*b*/` |
| `void f() { return /*a*/ ; }` | `fn void f()` / > `return` / > `note< /*a*/` |
| `enum { K = 1, };` | `type, enum` / > `val K = 1` |
| `int d = [] { int i = 0; return i; }();` in a class | `var int d = [] {...}()` / > `lam` / >> `let int i = 0` / >> `return i` |
| `if (x) f() /*m*/ ;` | `if~ (x)` / > `do f()` / `note< /*m*/` |
| `if (x) f() /*m*/ ; else g() /*n*/ ;` | `if~ (x)` / > `do f()` / > `note< /*m*/` / `else~` / > `do g()` / `note< /*n*/` |
| `for (;;) if (x) f() /*m*/ ;` | `for~ (;;)` / > `if~ (x)` / >> `do f()` / `note< /*m*/` |
| `using T = decltype([](int a) { int b = a; return b; });` | `use using T = decltype([](int a) { int b = a; return b; })` |
| `auto m = [] { /* none */ };` | `let auto m = [] { /* none */ }` |
| `#include <map> // m` | `include <map>` / `note< // m` |
| `int $a = 1;` | `var int $$a = 1` |
| `namespace a::b { inline namespace v { int z; } }` | `ns namespace a::b` / > `ns inline namespace v` / >> `var int z` |

These must be refused or reported: `if~ (a)` with two `do` children; `if~ (a)` over `if~ (b)` followed by `else~` at the
depth of the first; `do T(x)` for a type `T`; `do g(a); g(a)`; `catch` after `do`; `note<` as the first line of a file.
