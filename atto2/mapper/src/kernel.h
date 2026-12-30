#pragma once
#include <cstdint>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace atto2 {

enum class Kind : uint8_t {
    Var, Let, Use, Decl, Fn, Type, Tail, Val, Access, Ns, Mod,
    Do, Nop, Return, CoReturn, Break, Continue, Goto, Label, Case, Default, Attr, Block,
    If, Elif, Else, For, While, Switch, Repeat, Try, Catch,
    Include, Pp, Off, Note, Lam, Mac, Raw,
};

struct KindInfo {
    std::string_view name;
    std::string_view prints; // the keyword that the generator prints before the text
    std::string_view flags;  // flags the kind may carry
    bool frame;              // the kind may have children other than lam
    bool opens_lambdas;
    bool text;               // the kind may have text
};

const KindInfo& info(Kind kind);
bool find_kind(std::string_view name, Kind& kind);

// Inside a text, '\n' is a line end between tokens (written "| ") and EXACT a line end whose following bytes are kept
// (written "|="). A carriage return cannot occur otherwise: normalise() removes it.
constexpr char EXACT = '\r';

struct Line {
    int depth = 0;
    Kind kind = Kind::Raw;
    char flag = 0;
    std::string id;
    std::string text;
    bool blank = false;  // a blank line stands before it
    int number = 0;      // line in the atto file, from 1
    std::string cause;   // importer only: why a raw line is raw
    size_t inactive = 0; // importer only: inactive tokens inside a raw line

    bool is(Kind k) const { return kind == k; }
    bool is_frame() const { return info(kind).frame || (kind == Kind::Mac && flag); }
    bool opens_lambdas() const { return info(kind).opens_lambdas || (kind == Kind::Mac && flag); }
    bool is_dependent() const {
        return is(Kind::Else) || is(Kind::Elif) || is(Kind::Catch) || is(Kind::Tail);
    }
    bool same(const Line& o) const {
        return depth == o.depth && kind == o.kind && flag == o.flag && text == o.text && blank == o.blank;
    }
};

struct Unit {
    std::string path;
    std::vector<Line> lines;
};

struct KernelError : std::runtime_error {
    int line;
    KernelError(int line, const std::string& message)
        : std::runtime_error("line " + std::to_string(line) + ": " + message), line(line) {}
};

// Removes a byte order mark and turns every line end into LF.
std::string normalise(std::string_view text);

// Throws KernelError for text that is not in the form of kernel.md, section 1.
Unit parse_unit(std::string_view text);
std::string print_unit(const Unit& unit);

// The index after the last line below lines[i].
size_t subtree_end(const std::vector<Line>& lines, size_t i);

// Offsets of the markers {...} in a text.
std::vector<size_t> find_markers(const std::string& text);

// The checks of kernel.md, 12.2, that need no Clang.
std::vector<KernelError> check_lines(const Unit& unit);

// The same checks for the item that starts at lines[i] and goes to the end.
bool check_item(const std::vector<Line>& lines, size_t i);

} // namespace atto2
