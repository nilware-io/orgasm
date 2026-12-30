#pragma once
#include "kernel.h"
#include "tokens.h"
#include <map>
#include <string>
#include <vector>

namespace atto2 {

// What the importer takes from Clang: a tree of offsets into the main file, never text.
struct Item {
    enum class Shape : uint8_t {
        Plain,
        Call,      // one macro invocation is the whole item
        MacroEdge, // an invocation that opens or closes a namespace
        MacroHead, // an invocation supplies the head, the source has the body
        Body,      // the body of a frame; its kind means nothing
        Lambda,    // an opened lambda body
    };
    static constexpr size_t NONE = size_t(-1);

    Kind kind = Kind::Raw;
    Shape shape = Shape::Plain;
    bool is_statement = false; // attributes in front are a line of their own
    bool is_enum = false;
    bool braced = false;       // bodies only
    size_t begin = NONE;
    size_t end = NONE;
    size_t paren_end = NONE;   // the ')' that ends the head of if, for, while, switch, repeat
    size_t open_brace = NONE;
    size_t close_brace = NONE;
    size_t while_word = NONE;
    std::string cause;         // for Kind::Raw: why
    std::vector<Item> children; // members, statements, or the bodies of a frame in source order
    std::vector<Item> lambdas;
};

struct Outline {
    std::vector<Item> items;
    std::vector<Span> skipped;             // see inactive_regions()
    std::map<size_t, size_t> pragma_calls; // invocations with a _Pragma in the expansion: begin to end
    std::map<size_t, size_t> calls;        // all invocations: begin to end
};

} // namespace atto2
