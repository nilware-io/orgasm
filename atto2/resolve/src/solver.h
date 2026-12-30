#pragma once
// The two-way resolve of section C of the design: constraints from one probe, answers proposed from one frozen state,
// applied together and checked by Clang. Works on the probe only; it never sees the original types.
#include "engine.h"
#include "marks.h"
#include <map>
#include <random>

namespace atto {

// Where the design leaves a choice open, or where the repository's own code showed a better one. See RESULTS.md.
struct Rules {
    // true: the rules as the design has them; then an initialiser against another type at a use leaves the hole open
    bool design = true;
    bool size_use_blocks_int = false;   // `$_ i = 0; i < v.size()`: open instead of int
    bool index_param_asks = true;       // a parameter written as size_t asks like any other
    bool shape_from_base = true;        // shared_ptr<B> wanted from make_shared<$_>(): ask B
    bool address_asks = true;           // f(&x) with a T* parameter asks for T
    bool explicit_asks = true;          // T(x), T v(x): x is asked for T by its copy constructor; `$_ v(x)` takes x's type
    bool shift_defaults = true;         // $(1) << n may become int
    bool point_can_be_int = true;       // $(20.0) may become int
    bool bool_promotes = true;          // `$_ changed |= f()` with a bool f: int
    bool reads_ask_float = true;        // `$_ i = 0; .. i * 0.5f` where i is only read: float
    bool binds_references = false;      // a known class argument fits `const T&`. Missing in the runs of RESULTS.md; see STRICT.md
    bool operand_hints = true;          // `x < 10` decides a parameter or variable that nothing else asks
    // strict text only. true: an operand without a marker says the type of the other one, as in the first two freezes. That is
    // wrong for a class with such an operator, and between T* and const T*. See STRICT.md
    bool trust_operators = false;
};
Rules rules_named(const std::string& name);

// How the text is read. `plain`: today's text, no markers. `strict`: a marker stands at every silent conversion, and a
// use without one says the type exactly. `partly`: only the places in `known` say whether there is a marker.
struct Text {
    enum Reading { plain, partly, strict } reading = plain;
    Marks marks;                        // this and the text is all that the solver gets
    std::set<Span> known;
    bool check = true;                  // refuse answers with which the conversions are not those of the text
};

enum class State { open, several, conflict, any_type, solved };
const char* state_name(State s);

struct Answer {
    State state = State::open;
    clang::QualType type;
    std::string value;
    bool preferred = false;             // C++ would accept others
    std::string from;                   // which constraint gave it
    std::string shape;                  // what is known of an open type: list<?, ?, ?>
    std::vector<clang::QualType> offers;
    std::string why_open;               // strict text: silent, marked, disagree, two answers, refused
    bool named = false;                 // a marker named the type
};

// A contradiction the solver can show: where it is, and which hole it is about (-1: none).
struct Report {
    unsigned at;
    int hole;
    std::string what;
};

struct Outcome {
    std::vector<Answer> holes;
    int rounds = 0, probes = 0, questions = 0;
    double ms = 0;
    bool limit = false;
    std::vector<Report> reports;        // strict text only
};

struct Request {
    std::string params, body;
    std::vector<bool> is_value;
    ProbeForm form = ProbeForm::plain;
    Rules rules;
    Text text;
    bool own_signature_open = false;    // a parameter is a hole: what Clang knows about this function is then the answer key
    unsigned seed = 0;                  // 0: source order, else shuffled
};

Outcome solve(Service& s, const Request& r);
Probe open_probe(Service& s, const Request& r);       // the first probe of solve(): every hole open

}
