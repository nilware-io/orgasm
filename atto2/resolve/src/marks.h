#pragma once
// Strict text (resolve/STRICT_RULE.md): the places where an expression of the text meets the type that is wanted there, and
// whether C++ converts silently. Works on complete and on half-typed programs; what depends on a hole is not decided.
#include "engine.h"
#include <map>

namespace atto {

using Span = std::pair<unsigned, unsigned>;      // offsets in the body text

// One place. The same function finds the span for the importer and for the solver.
struct Edge {
    Span at{};
    bool text = false;               // false: inside a macro, no marker can stand there
    bool decided = false;            // both types are known
    bool marked = false;
    bool fixed = false;              // the place wants one type; false where 1.3 lets any type stand
    const char* role = "";
    clang::QualType from, to;        // of the expression as written, and what C++ makes of it
    clang::QualType receiver;        // type of the variable, parameter or other operand that receives it, if there is one
};

struct Places {
    clang::ASTContext& c;
    const Probe& p;
    // Below everything that C++ added: what stands in the text.
    static clang::Expr* written(clang::Expr* e);
    bool span(const clang::Expr* e, Span& at) const;      // false inside a macro
    clang::QualType plain(clang::QualType t) const;       // without reference and outermost const, arrays decayed
    bool same(clang::QualType a, clang::QualType b) const;
    // The free conversions of section 1.3 that keep the type up to const, and nullptr to a pointer.
    bool free_pair(clang::QualType from, clang::QualType to) const;
};

// `own_open`: a parameter of the function is a hole, so what Clang makes of a call of the function itself is the answer key.
std::vector<Edge> edges(Service& s, const Probe& p, bool own_open = false);

// A marker of the text. The names are there only in the variants that have them.
struct Mark {
    clang::QualType target, source;
};
using Marks = std::map<Span, Mark>;

// span -> marked, for the visible spans of which every edge is decided
std::map<Span, bool> decided(const std::vector<Edge>& e);

}
