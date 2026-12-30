#pragma once
// Type functions backwards (D.3 of the design): `F<..>::type == X` and `F<..>::value == n`, where F is a real class
// template. Each specialisation is a possible arm; an arm is taken only if it is the only one that can still give the
// result, looking two calls ahead. No arm is ever tried out.
#include "engine.h"

namespace atto {

struct TypeGoal {
    clang::QualType call;            // a dependent `typename F<..>::name`, or
    clang::Expr* value = nullptr;    // a dependent `F<..>::name`
    clang::QualType type;            // what it must be
    long number = 0;
};

struct TypeAnswer {
    int hole;
    clang::QualType type;            // null if only part is known
    std::string value;               // of a value hole
    std::string shape;               // `list<?, ?, ?>`
};

struct TypeResult {
    bool conflict = false;
    int steps = 0;
    std::vector<TypeAnswer> answers;
};

TypeResult solve_types(clang::Sema& s, clang::SourceLocation at, const std::vector<TypeGoal>& goals, unsigned seed);

}
