#include "count.h"
#include "tokens.h"
#include <algorithm>

namespace atto2 {

namespace {

struct Hidden {
    size_t hidden = 0;
    size_t short_lambda = 0;
};

// Whether the brace at `open` starts the body of a requires expression.
bool is_requirement_body(const std::vector<std::string>& words, size_t open) {
    size_t i = open;
    if (i > 0 && words[i - 1] == ")") {
        int depth = 0;
        while (i > 0) {
            i--;
            depth += (words[i] == ")") - (words[i] == "(");
            if (depth == 0) break;
        }
    }
    return i > 0 && words[i - 1] == "requires";
}

Hidden count_hidden(std::string text) {
    std::replace(text.begin(), text.end(), EXACT, '\n');
    std::vector<std::string> words;
    for (const Token& token : tokenize(text)) {
        if (token.kind != TokenKind::Comment) words.push_back(token_text(text, token));
    }
    struct Group { size_t open; size_t semicolons = 0; size_t last = 0; };
    std::vector<Group> open;
    std::vector<uint8_t> state(words.size(), 0); // 1 in a short body, 2 in a hidden one
    for (size_t i = 0; i < words.size(); i++) {
        if (words[i] == "{") open.push_back({i});
        if (open.empty()) continue;
        if (words[i] == ";") { open.back().semicolons++; open.back().last = i; }
        if (words[i] != "}") continue;
        Group group = open.back();
        open.pop_back();
        if (group.semicolons == 0 || is_requirement_body(words, group.open)) continue;
        uint8_t mark = group.semicolons == 1 && group.last + 1 == i ? 1 : 2;
        for (size_t k = group.open; k <= i; k++) state[k] = std::max(state[k], mark);
    }
    return {size_t(std::count(state.begin(), state.end(), 2)), size_t(std::count(state.begin(), state.end(), 1))};
}

size_t count_define(std::string text) {
    std::replace(text.begin(), text.end(), EXACT, '\n');
    std::vector<std::string> words;
    for (const Token& token : tokenize(text)) {
        if (token.kind != TokenKind::Comment) words.push_back(token_text(text, token));
    }
    return words.size() > 1 && words[1] == "define" ? words.size() : 0;
}

} // namespace

Counts count_opaque(const Unit& unit) {
    Counts counts;
    for (const Line& line : unit.lines) {
        std::string kind(info(line.kind).name);
        if (line.flag && line.flag != '<') kind += line.flag;
        counts.kinds[kind]++;
        switch (line.kind) {
        case Kind::Pp: counts.define += count_define(line.text); continue;
        case Kind::Note: case Kind::Include: continue;
        case Kind::Off: case Kind::Raw: {
            std::string text = line.text;
            std::replace(text.begin(), text.end(), EXACT, '\n');
            size_t tokens = count_tokens(text);
            counts.inactive += line.is(Kind::Off) ? tokens : line.inactive;
            if (line.is(Kind::Off)) continue;
            counts.raw += tokens;
            counts.causes["raw: " + (line.cause.empty() ? "written by hand" : line.cause)] += tokens;
            continue;
        }
        default: break;
        }
        if (line.is(Kind::Mac)) {
            std::string text = line.text;
            std::replace(text.begin(), text.end(), EXACT, '\n');
            counts.macro += count_tokens(text);
        }
        if (line.text.find('{') == std::string::npos) continue;
        Hidden hidden = count_hidden(line.text);
        counts.hidden += hidden.hidden;
        counts.short_lambda += hidden.short_lambda;
        if (hidden.hidden) counts.causes["hidden: a body in the text of " + kind] += hidden.hidden;
    }
    return counts;
}

} // namespace atto2
