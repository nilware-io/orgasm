// Tests of the parts that need no Clang: tokens, the file form, the line rules, the generator, the counts.
#include "count.h"
#include "gen.h"
#include "kernel.h"
#include "tokens.h"
#include <iostream>

using namespace atto2;

static int failures = 0;

static void check(bool good, const std::string& what) {
    if (good) return;
    failures++;
    std::cerr << "FAIL " << what << "\n";
}

static void check_tokens(const std::string& source, const std::vector<std::string>& wanted) {
    std::vector<std::string> found;
    for (const Token& token : tokenize(source)) found.push_back(token_text(source, token));
    std::string shown;
    for (const std::string& word : found) shown += "[" + word + "]";
    check(found == wanted, "tokens of " + source + ": " + shown);
}

static std::string file(const std::string& body) { return "atto kernel 2\nunit a.cpp\n\n" + body; }

static void check_gen(const std::string& kernel, const std::string& cpp) {
    Unit unit = parse_unit(file(kernel));
    std::vector<KernelError> errors = check_lines(unit);
    check(errors.empty(), "line rules on:\n" + kernel + (errors.empty() ? "" : errors[0].what()));
    std::string found = generate(unit);
    check(found == cpp, "generated from:\n" + kernel + "--- wanted\n" + cpp + "--- got\n" + found);
}

static void check_refused(const std::string& text, const std::string& what) {
    try {
        check(!check_lines(parse_unit(text)).empty(), "accepted: " + what);
    } catch (const KernelError&) {
    }
}

int main() {
    check_tokens("a+++b", {"a", "++", "+", "b"});
    check_tokens("x<::y> <:3:>", {"x", "<", "::", "y", ">", "<:", "3", ":>"});
    check_tokens("1'000'000.5e+3f 'a' 0x1p-3", {"1'000'000.5e+3f", "'a'", "0x1p-3"});
    check_tokens("u8R\"x(a)\" )x\" L\"b\"_s \"c\"sv \"d\"PRI", {"u8R\"x(a)\" )x\"", "L\"b\"_s", "\"c\"sv", "\"d\"", "PRI"});
    check_tokens("lo\\\nng /* a */ // b \\\nc", {"long", "/* a */", "// b \\\nc"});
    check_tokens("don't stop", {"don", "'t stop"});
    check_tokens("a\\u00e9b $x a$b", {"a\\u00e9b", "$x", "a$b"});
    check_tokens("p->*q <=> r...", {"p", "->*", "q", "<=>", "r", "..."});

    std::string directive = "#define A(x) x /* in */ + \\\n  1 // out";
    check(directive.substr(0, directive_end(directive, 0)).ends_with("1"), "a comment behind a directive is outside");
    directive = "#include <a//b.h> // out";
    check(directive.substr(0, directive_end(directive, 0)) == "#include <a//b.h>", "a header name with //");

    std::string branches = "#if 0\nit's\n#  if 1\n#  else\n#  endif\n#elif 0\nb\n#else\nc\n#endif\n";
    std::vector<Span> regions = inactive_regions(branches, {{0, branches.find("#else\nc")}});
    check(regions.size() == 2, "two skipped branches are two regions");

    check(normalise("\xEF\xBB\xBF" "a\r\nb\rc\n") == "a\nb\nc\n", "normalise");

    check_gen("fn int f(int x)\n  if~ (x > 3)\n    attr [[likely]]\n    block\n      return 1\n  elif (x)\n    nop\n  return\n",
              "int f(int x) {\n  if (x > 3)\n    [[likely]]\n    {\n      return 1;\n    }\n  else if (x) {\n    ;\n  }\n"
              "  return;\n}\n");
    check_gen("type, enum E\n  val a\n  note< // one\n  val b = 2\ntype struct\n  var int q\ntail s\n",
              "enum E {\n  a, // one\n  b = 2,\n};\nstruct {\n  int q;\n} s;\n");
    check_gen("var auto l = [](int i) {...}(1)\n  lam\n    let int j = i\n    return j\n",
              "auto l = [](int i) {\n    int j = i;\n    return j;\n  }(1);\n");
    check_gen("pp #define A(x) x\n| + 1\ninclude <a>\nvar const char* s = R\"(a\n|=  b)\"\n",
              "#define A(x) x \\\n    + 1\n#include <a>\nconst char* s = R\"(a\n  b)\";\n");
    check_gen("fn void f()\n  repeat while (a)\n    do $$x$$++\n  repeat~ while (b)\n    nop\n",
              "void f() {\n  do {\n    $x$++;\n  } while (a);\n  do\n    ;\n  while (b);\n}\n");

    std::string loose = file("\n\nvar int a\n\n\nvar int b\ntype struct s\n\n  var int c\n");
    std::string tidy = file("var int a\n\nvar int b\ntype struct s\n  var int c\n");
    check(print_unit(parse_unit(loose)) == tidy, "fmt: blank lines");

    check_refused("unit a.cpp\n", "no version line");
    check_refused(file("var~ int a\n"), "a flag of another kind");
    check_refused(file("fn void f()\n  else\n"), "else without if");
    check_refused(file("fn void f()\n  if~ (a)\n    while~ (b)\n      if (c)\n  else\n"), "else of an inner if");

    Unit unit = parse_unit(file("raw a b;\nmac M([] { x; y; })\nvar auto f = [] { return 1; }\noff no code\n"));
    Counts counts = count_opaque(unit);
    check(counts.raw == 3 && counts.hidden == 6 && counts.short_lambda == 5 && counts.macro == 11 && counts.inactive == 2,
          "counts: " + std::to_string(counts.raw) + " " + std::to_string(counts.hidden) + " " +
              std::to_string(counts.short_lambda) + " " + std::to_string(counts.macro) + " " + std::to_string(counts.inactive));

    if (failures == 0) std::cout << "all good\n";
    return failures != 0;
}
