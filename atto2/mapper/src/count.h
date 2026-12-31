#pragma once
#include "kernel.h"
#include <map>

namespace atto2 {

// kernel.md, section 13. All numbers are tokens; comments are not tokens.
struct Counts {
    size_t raw = 0;
    size_t hidden = 0;
    size_t short_lambda = 0;
    size_t macro = 0;
    size_t inactive = 0;                   // in off lines and in raw lines
    size_t define = 0;                     // in #define lines: code that the canvas shows as text
    std::map<std::string, size_t> causes;  // of raw and of hidden, by reason
    std::map<std::string, size_t> kinds;   // lines of each kind, flags ~ + , included
};

Counts count_opaque(const Unit& unit);

} // namespace atto2
