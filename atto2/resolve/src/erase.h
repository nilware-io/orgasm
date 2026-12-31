#pragma once
// What can be erased from a function, and the text with holes. The original types found here are the answer key; the
// solver never sees this file.
#include "engine.h"
#include <map>

namespace atto {

enum class Kind { local, param, pin, literal, targ, type_targ, value_targ };
const char* kind_name(Kind k);

struct Site {
    Kind kind;
    unsigned begin = 0, end = 0;     // replaced range in the body text; a param has none
    std::string before, after;       // written around the hole name
    clang::QualType truth;           // for a value: its type
    std::string value;               // for a value hole
    std::string name;                // of the variable, or the literal as written
    bool internal = false;           // param of a function no other file sees
    unsigned index = 0;              // of a param
    bool has_init = false;
    bool group = false;              // one written type shared by several names
};

struct Found {
    std::vector<Site> sites;
    std::map<std::string, int> excluded;   // reason -> count
    bool names_itself = false;             // the function calls itself or takes its own address
};

Found find_sites(Service& s, const Probe& original);

struct Erased {
    std::string params, body;
};
Erased write_probe(clang::FunctionDecl* f, const std::string& body, const std::vector<Site>& sites, const std::vector<int>& chosen);

// Canonical, and equal for "the same" lambda or local class in two probes with one layout.
std::string type_text(clang::QualType t, clang::ASTContext& c);

// Everything the typed program decided, in source order: chosen functions, and the types and constants of arithmetic.
struct Facts {
    std::vector<std::string> calls, values;
    bool operator==(const Facts&) const = default;
};
Facts facts(Service& s, const Probe& p);

}
