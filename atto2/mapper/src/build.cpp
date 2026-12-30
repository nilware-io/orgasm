#include "build.h"
#include <algorithm>

namespace atto2 {

namespace {

using Shape = Item::Shape;

// The source of an item does not have the shape of its kind. The item becomes raw, or else the item around it.
struct Mismatch : std::runtime_error {
    using std::runtime_error::runtime_error;
};

struct Builder {
    const std::string& source;
    std::vector<Token> tokens;
    std::map<size_t, size_t> calls;        // macro invocations: first token to the token behind the last
    std::map<size_t, size_t> pragma_calls; // those with a _Pragma in the expansion
    std::vector<Line> lines;
    size_t at = 0; // the first token that no line holds yet

    Builder(const std::string& s, const Outline& outline)
        : source(s), tokens(tokenize_file(s, inactive_regions(s, outline.skipped))) {
        add_calls(calls, outline.calls);
        add_calls(pragma_calls, outline.pragma_calls);
    }

    void add_calls(std::map<size_t, size_t>& to, const std::map<size_t, size_t>& offsets) {
        for (auto& [begin, end] : offsets) {
            // Calls in the condition of a directive are inside its token and start no line.
            if (index_of(end) > index_of(begin)) to[index_of(begin)] = index_of(end);
        }
    }

    // ─── Tokens ───

    size_t index_of(size_t offset) const {
        if (offset == Item::NONE) throw Mismatch("a part of it is not in this file");
        auto before = [](const Token& t, size_t o) { return t.begin < o; };
        return size_t(std::lower_bound(tokens.begin(), tokens.end(), offset, before) - tokens.begin());
    }
    std::string_view word(size_t i) const {
        if (i >= tokens.size()) return "";
        return std::string_view(source).substr(tokens[i].begin, tokens[i].end - tokens[i].begin);
    }
    bool is(size_t i, std::string_view w) const { return word(i) == w; }
    bool is_comment(size_t i) const { return i < tokens.size() && tokens[i].kind == TokenKind::Comment; }
    bool is_directive(size_t i) const { return i < tokens.size() && tokens[i].is_directive(); }
    bool is_trivia(size_t i) const { return i < tokens.size() && tokens[i].is_trivia(); }
    size_t skip_comments(size_t i) const {
        while (is_comment(i)) i++;
        return i;
    }
    size_t skip_trivia(size_t i) const {
        while (is_trivia(i)) i++;
        return i;
    }
    size_t trim_comments(size_t begin, size_t end) const {
        while (end > begin && is_comment(end - 1)) end--;
        return end;
    }
    std::string_view gap_before(size_t i) const {
        size_t begin = i == 0 ? 0 : tokens[i - 1].end;
        return std::string_view(source).substr(begin, tokens[i].begin - begin);
    }
    bool starts_attribute(size_t i) const { return (is(i, "[") && is(skip_comments(i + 1), "[")) || is(i, "__attribute__"); }
    void expect(size_t i, std::string_view w, const char* cause) const {
        if (!is(i, w)) throw Mismatch(cause);
    }

    // ─── Lines ───

    static std::string keep_line_ends(std::string_view text) {
        std::string out(text);
        std::replace(out.begin(), out.end(), '\n', EXACT);
        return out;
    }

    size_t add(int depth, Kind kind, std::string text, char flag = 0, size_t first = Item::NONE) {
        Line line;
        line.depth = depth;
        line.kind = kind;
        line.flag = flag;
        line.text = std::move(text);
        if (first != Item::NONE && first > 0 && flag != '<' && !lines.empty() && lines.back().depth >= depth) {
            std::string_view gap = gap_before(first);
            line.blank = std::count(gap.begin(), gap.end(), '\n') >= 2;
        }
        lines.push_back(std::move(line));
        return lines.size() - 1;
    }

    // Whether the comment is on the line where the text before it ends, and the generator can print it there.
    bool can_stand_behind(size_t i) const {
        bool same_line = i > 0 && gap_before(i).find('\n') == std::string_view::npos;
        bool after_line_comment = !lines.empty() && lines.back().is(Kind::Note) && lines.back().text.starts_with("//");
        return same_line && !after_line_comment && !lines.empty();
    }

    void add_note(int depth, size_t i) {
        add(depth, Kind::Note, keep_line_ends(word(i)), can_stand_behind(i) ? '<' : 0, i);
    }

    static std::string blanks(std::string_view gap) {
        if (gap.find('\n') != std::string_view::npos) return "\n";
        return std::string(gap.size(), ' ');
    }

    void add_directive(int depth, size_t i) {
        std::string_view directive = word(i);
        if (tokens[i].kind == TokenKind::Inactive) {
            add(depth, Kind::Off, keep_line_ends(directive), 0, i);
            return;
        }
        std::string text;
        size_t pos = 0;
        size_t name_end = 0;
        bool header = false;
        for (int n = 0; pos < directive.size(); n++) {
            size_t next = skip_space(directive, pos);
            text += blanks(directive.substr(pos, next - pos));
            pos = next;
            if (pos >= directive.size()) break;
            Token token = next_token(directive, pos);
            size_t close = directive.find('>', pos);
            if (header && directive[pos] == '<' && close != std::string_view::npos) token = {TokenKind::String, pos, close + 1};
            token.end = std::min(token.end, directive.size());
            text += keep_line_ends(token_text(directive, token));
            std::string_view name = directive.substr(token.begin, token.end - token.begin);
            if (token.kind != TokenKind::Comment) header = n == 1 && (name == "include" || name == "include_next");
            if (n == 1 && name == "include" && directive[0] == '#') name_end = text.size();
            pos = token.end;
        }
        size_t operand = name_end;
        while (operand < text.size() && text[operand] == ' ') operand++;
        bool include = name_end > 0 && operand < text.size() && text[operand] != '\n';
        add(depth, include ? Kind::Include : Kind::Pp, include ? text.substr(operand) : text, 0, i);
    }

    void add_trivia(int depth, size_t limit) {
        while (at < limit && is_trivia(at)) {
            if (is_comment(at)) add_note(depth, at);
            else add_directive(depth, at);
            at++;
        }
    }

    // The comments that stand before a token that the generator prints.
    void add_crossing_comments(int depth, size_t begin, size_t end) {
        for (size_t i = begin; i < end; i++) {
            if (is_directive(i)) throw Mismatch("a directive inside a construct");
            if (!is_comment(i)) throw Mismatch("unexpected token before a brace or semicolon");
            add_note(depth, i);
        }
    }

    // ─── Texts ───

    struct Text {
        std::string text;
        size_t end; // the first of the comments that were left out behind it
        std::vector<std::pair<size_t, const Item*>> lambdas = {};
    };

    Text read_text(size_t begin, size_t end, const std::vector<Item>& lambdas = {}) const {
        end = std::max(begin, trim_comments(begin, end));
        Text out{"", end};
        bool own_marker = false;
        for (size_t i = begin; i < end; i++) {
            own_marker |= is(i, "{") && is(i + 1, "...") && is(i + 2, "}");
        }
        for (size_t i = begin; i < end; i++) {
            if (i > begin) out.text += blanks(gap_before(i));
            auto lambda = std::find_if(lambdas.begin(), lambdas.end(), [&](const Item& x) {
                return index_of(x.open_brace) == i;
            });
            if (!own_marker && lambda != lambdas.end()) {
                out.text += "{...}";
                out.lambdas.emplace_back(i, &*lambda);
                i = index_of(lambda->end) - 1;
                continue;
            }
            if (is_directive(i)) throw Mismatch("a directive inside a construct");
            std::string text = token_text(source, tokens[i]);
            if (tokens[i].kind == TokenKind::Identifier && text.find('$') != std::string::npos) {
                std::string doubled;
                for (char c : text) doubled += c == '$' ? "$$" : std::string(1, c);
                text = doubled;
            }
            out.text += keep_line_ends(text);
        }
        return out;
    }

    void add_lambdas(int depth, const Text& text) {
        size_t resume = at;
        for (auto& [open, lambda] : text.lambdas) {
            add(depth, Kind::Lam, "");
            at = open + 1;
            for (const Item& child : lambda->children) add_item(depth + 1, child);
            add_leftover(depth + 1, index_of(lambda->end) - 1);
        }
        at = resume;
    }

    void add_raw(int depth, size_t end, const std::string& cause) {
        if (end <= at) throw Mismatch(cause);
        end = trim_comments(at + 1, end);
        size_t next = skip_comments(end);
        if (is(next, ";") && !is(end - 1, ";")) end = next + 1;
        add_trivia(depth, end);
        if (end <= at) return;
        std::string_view text = std::string_view(source).substr(tokens[at].begin, tokens[end - 1].end - tokens[at].begin);
        size_t i = add(depth, Kind::Raw, keep_line_ends(text), 0, at);
        lines[i].cause = cause;
        for (size_t k = at; k < end; k++) {
            if (tokens[k].kind == TokenKind::Inactive) lines[i].inactive += count_tokens(word(k));
        }
        at = end;
    }

    // ─── Tokens of no item ───

    // What follows the tokens, as far as it matters for them.
    enum class Before { Other, Nop, Keyword };

    // An invocation that stands alone. One that expands to something else than _Pragma takes the ';' behind it.
    bool add_loose_call(int depth, size_t end, bool closing, Before before) {
        if (is(at, "_Pragma")) {
            size_t close = at;
            while (close < end && !is(close, ")")) close++;
            if (close >= end) return false;
            add(depth, Kind::Mac, read_text(at, close + 1).text, 0, at);
            at = close + 1;
            return true;
        }
        if (auto call = pragma_calls.find(at); call != pragma_calls.end()) {
            if (call->second > end) return false;
            size_t after = call->second;
            add(depth, Kind::Mac, read_text(at, after).text, 0, at);
            at = after;
            return true;
        }
        auto call = calls.find(at);
        if (call == calls.end() || call->second > end) return false;
        size_t after = call->second;
        size_t next = skip_comments(after);
        bool semicolon = is(next, ";") && (next < end || before == Before::Nop);
        // Text of the next item cannot hold a directive, and a keyword must be its first token.
        bool alone = closing || before == Before::Keyword || (next < end && is_directive(skip_calls(after)));
        if (!semicolon && !alone) return false;
        if (semicolon) after = next + 1;
        add(depth, Kind::Mac, read_text(at, after).text, 0, at);
        at = after;
        return true;
    }

    size_t skip_calls(size_t i) const {
        while (true) {
            i = skip_comments(i);
            auto call = calls.find(i);
            if (call == calls.end()) return i;
            i = call->second;
        }
    }

    // Module lines and explicit instantiations can be missing from the tree. They end at the next ';'.
    bool add_loose_statement(int depth, size_t end) {
        size_t semicolon = at;
        int nesting = 0;
        bool cut = false;
        for (; semicolon < end; semicolon++) {
            cut |= is_directive(semicolon);
            if (is_directive(semicolon)) continue;
            std::string_view w = word(semicolon);
            if (w == ";" && nesting == 0) break;
            nesting += (w == "(" || w == "{" || w == "[") - (w == ")" || w == "}" || w == "]");
        }
        if (semicolon >= end) return false;
        if (cut) {
            add_raw(depth, semicolon + 1, "a directive inside a construct");
            return true;
        }
        size_t first = at + is(at, "export");
        size_t second = skip_comments(first + 1);
        bool named = second < tokens.size() && (tokens[second].kind == TokenKind::Identifier ||
                                                tokens[second].kind == TokenKind::String || is(second, ";") ||
                                                is(second, ":") || is(second, "<"));
        if ((is(first, "module") || is(first, "import")) && named) {
            add_leaf(depth, Kind::Mod, 0, semicolon, true);
        } else if (is(at, "template") || is(at, "extern") || is(at, "static_assert")) {
            add_leaf(depth, Kind::Decl, 0, semicolon, true);
        } else {
            add_raw(depth, semicolon + 1, "tokens that Clang gives to no item");
        }
        return true;
    }

    // Tokens before `end` that belong to no item. What stays is the beginning of the next item, unless closing.
    void add_loose(int depth, size_t end, bool closing, Before before = Before::Other) {
        while (true) {
            add_trivia(depth, end);
            if (at >= end) return;
            if (add_loose_call(depth, end, closing, before)) continue;
            if (is(at, ";")) {
                add_leaf(depth, Kind::Nop, 0, at, true);
                continue;
            }
            if (add_loose_statement(depth, end)) continue;
            if (!closing) return;
            size_t stop = at;
            while (stop < end && !is_trivia(stop)) stop++;
            add_raw(depth, stop, "tokens that Clang gives to no item");
        }
    }
    void add_leftover(int depth, size_t end) { add_loose(depth, end, true); }

    // ─── Items ───

    static Before what_follows(const Item& item) {
        if (item.kind == Kind::Nop) return Before::Nop;
        bool keyword = item.shape == Shape::Plain && item.is_statement &&
                       (!info(item.kind).prints.empty() || item.kind == Kind::Block || item.kind == Kind::Repeat);
        return keyword ? Before::Keyword : Before::Other;
    }

    void add_item(int depth, const Item& item) {
        // An item that ends in an included file stays behind as loose tokens.
        if (item.begin == Item::NONE || item.end == Item::NONE) return;
        size_t end = index_of(item.end);
        if (end <= at) return;
        size_t begin = index_of(item.begin);
        add_loose(depth, begin, false, what_follows(item));
        add_trivia(depth, end);
        if (end <= at) return;
        if (item.is_statement && item.kind != Kind::Attr && at < begin && starts_attribute(at)) {
            add_leaf(depth, Kind::Attr, 0, begin, false);
            add_trivia(depth, begin);
        }
        size_t first_token = at;
        size_t first_line = lines.size();
        try {
            build(depth, item);
            if (!check_item(lines, first_line)) throw Mismatch("lines that the format does not allow");
        } catch (const Mismatch& mismatch) {
            at = first_token;
            lines.resize(first_line);
            add_raw(depth, end, item.kind == Kind::Raw ? item.cause : mismatch.what());
        }
    }

    // One line from tokens [at + skip, end), where the generator prints what stands at `end` if `prints_end`.
    void add_leaf(int depth, Kind kind, size_t skip, size_t end, bool prints_end, const std::vector<Item>& lambdas = {}) {
        static const std::vector<Item> none; // a Text points into the list it was given
        Text text = read_text(at + skip, end, info(kind).opens_lambdas ? lambdas : none);
        if (!info(kind).text && !text.text.empty()) throw Mismatch("unexpected token before a semicolon");
        add(depth, kind, text.text, 0, at);
        add_lambdas(depth + 1, text);
        if (!prints_end) { at = text.end; return; }
        add_crossing_comments(depth, text.end, end);
        at = end + 1;
    }

    size_t find_semicolon(size_t end) const {
        if (end > at && is(end - 1, ";")) return end - 1;
        while (!is(end, ";")) {
            if (end >= tokens.size() || is(end, "{") || is(end, "}")) throw Mismatch("no semicolon where one is expected");
            if (is_directive(end)) throw Mismatch("a directive inside a construct");
            end++;
        }
        return end;
    }

    void build(int depth, const Item& item) {
        size_t end = index_of(item.end);
        size_t keyword = info(item.kind).prints.empty() ? 0 : 1;
        if (item.shape == Shape::Call || item.shape == Shape::MacroEdge) return build_call(depth, item, end);
        if (item.shape == Shape::MacroHead) return build_macro_head(depth, item);
        switch (item.kind) {
        case Kind::Raw: throw Mismatch(item.cause);
        case Kind::Attr: return add_leaf(depth, Kind::Attr, 0, trim_comments(at, end), false);
        case Kind::Case: case Kind::Default:
            expect(at, info(item.kind).name, "a label from a macro");
            return add_leaf(depth, item.kind, 1, end, true);
        case Kind::Label: case Kind::Access: {
            size_t colon = at;
            while (!is(colon, ":")) {
                if (colon >= tokens.size() || is_directive(colon)) throw Mismatch("a label from a macro");
                colon++;
            }
            return add_leaf(depth, item.kind, 0, colon, true);
        }
        case Kind::Return: case Kind::CoReturn: case Kind::Break: case Kind::Continue: case Kind::Goto:
            expect(at, info(item.kind).prints, "a keyword from a macro");
            return add_leaf(depth, item.kind, keyword, find_semicolon(end), true, item.lambdas);
        case Kind::Do: case Kind::Nop: case Kind::Let: case Kind::Var: case Kind::Use: case Kind::Decl: case Kind::Mod:
            return add_leaf(depth, item.kind, 0, find_semicolon(end), true, item.lambdas);
        case Kind::Ns: return build_namespace(depth, item);
        case Kind::Type: return build_type(depth, item);
        case Kind::Fn: return build_function(depth, item);
        case Kind::Block:
            expect(at, "{", "a brace that is not a plain one");
            add(depth, Kind::Block, "", 0, at);
            at++;
            for (const Item& child : item.children) add_item(depth + 1, child);
            return close_frame(depth, item.close_brace);
        case Kind::Try: {
            expect(at, "try", "a keyword from a macro");
            size_t open = index_of(item.children[0].open_brace);
            add(depth, Kind::Try, "", 0, at);
            add_crossing_comments(depth + 1, at + 1, open);
            at = open;
            add_braced_body(depth, item.children[0]);
            return add_handlers(depth, item);
        }
        case Kind::Repeat: return build_repeat(depth, item);
        default: return build_head(depth, item.kind, item, {});
        }
    }

    void build_call(int depth, const Item& item, size_t end) {
        size_t next = skip_comments(end);
        if (item.shape == Shape::Call && is(next, ";")) end = next + 1;
        add(depth, Kind::Mac, read_text(at, end).text, 0, at);
        at = end;
    }

    void close_frame(int depth, size_t close_brace) {
        size_t close = index_of(close_brace);
        add_leftover(depth + 1, close);
        expect(at, "}", "a brace that is not a plain one");
        at++;
    }

    void build_namespace(int depth, const Item& item) {
        size_t open = at;
        while (open < tokens.size() && !is(open, "{")) open++;
        Text text = read_text(at, open);
        add(depth, Kind::Ns, text.text, 0, at);
        add_crossing_comments(depth + 1, text.end, open);
        at = open + 1;
        for (const Item& child : item.children) add_item(depth + 1, child);
        close_frame(depth, item.close_brace);
    }

    void build_type(int depth, const Item& item) {
        size_t open = index_of(item.open_brace);
        expect(open, "{", "a brace that is not a plain one");
        Text text = read_text(at, open);
        size_t line = add(depth, Kind::Type, text.text, 0, at);
        add_crossing_comments(depth + 1, text.end, open);
        at = open + 1;
        if (item.is_enum) {
            if (add_values(depth + 1, item)) lines[line].flag = ',';
        } else {
            for (const Item& child : item.children) add_item(depth + 1, child);
        }
        close_frame(depth, item.close_brace);
        size_t semicolon = at;
        for (int nesting = 0; nesting > 0 || !is(semicolon, ";"); semicolon++) {
            if (semicolon >= tokens.size()) throw Mismatch("no semicolon where one is expected");
            std::string_view w = word(semicolon);
            nesting += (w == "(" || w == "{" || w == "[") - (w == ")" || w == "}" || w == "]");
            if (nesting < 0) throw Mismatch("no semicolon where one is expected");
        }
        size_t tail_end = at;
        if (trim_comments(at, semicolon) > at) {
            size_t first = skip_comments(at);
            add_crossing_comments(depth + 1, at, first);
            Text tail = read_text(first, semicolon);
            add(depth, Kind::Tail, tail.text);
            tail_end = tail.end;
        }
        add_crossing_comments(depth, tail_end, semicolon);
        at = semicolon + 1;
    }

    // Returns whether a comma stands behind the last value.
    bool add_values(int depth, const Item& item) {
        size_t close = index_of(item.close_brace);
        bool comma = true;
        for (const Item& value : item.children) {
            size_t end = index_of(value.end);
            if (end <= at) continue;
            add_trivia(depth, end);
            if (value.shape == Shape::Call && !is(skip_comments(end), ",")) {
                add(depth, Kind::Mac, read_text(at, end).text, 0, at);
                at = end;
                continue;
            }
            if (!comma) throw Mismatch("the comma of an enumerator stands behind a directive");
            size_t stop = end;
            while (stop < close && !is(stop, ",") && !is_directive(stop)) stop++;
            comma = is(stop, ",");
            Text text = read_text(at, stop);
            add(depth, Kind::Val, text.text, 0, at);
            if (!is_directive(stop)) add_crossing_comments(depth, text.end, stop);
            else stop = text.end;
            at = stop + comma;
        }
        return comma && !item.children.empty();
    }

    void build_function(int depth, const Item& item) {
        size_t open = index_of(item.open_brace);
        expect(open, "{", "a brace that is not a plain one");
        Text text = read_text(at, open, item.lambdas);
        bool from_macro = item.shape == Shape::MacroHead;
        add(depth, from_macro ? Kind::Mac : Kind::Fn, text.text, from_macro ? '+' : 0, at);
        add_lambdas(depth + 1, text);
        add_crossing_comments(depth + 1, text.end, open);
        at = open;
        if (!item.children.empty() && item.children[0].shape == Shape::Body) {
            add_braced_body(depth, item.children[0]);
            return add_handlers(depth, item);
        }
        at++;
        for (const Item& child : item.children) add_item(depth + 1, child);
        close_frame(depth, item.close_brace);
    }

    void build_macro_head(int depth, const Item& item) {
        if (item.kind == Kind::Fn) return build_function(depth, item);
        const Item& body = item.children[0];
        size_t begin = index_of(body.braced ? body.open_brace : body.begin);
        int nesting = 0;
        for (size_t i = at; i < begin; i++) {
            nesting += (is(i, "(") || is(i, "{")) - (is(i, ")") || is(i, "}"));
            if (nesting == 0 && (is(i, ";") || is(i, "else"))) throw Mismatch("a macro supplies part of a statement");
        }
        Text text = read_text(at, begin, item.lambdas);
        if (text.text.empty()) throw Mismatch("a macro supplies part of a statement");
        add(depth, Kind::Mac, text.text, body.braced ? '+' : '~', at);
        add_lambdas(depth + 1, text);
        if (body.braced) add_crossing_comments(depth + 1, text.end, begin);
        at = body.braced ? begin : text.end;
        add_body(depth, body);
        if (!body.braced) release_notes(depth);
    }

    void build_repeat(int depth, const Item& item) {
        expect(at, "do", "a keyword from a macro");
        const Item body = with_braces_after(at + 1, item.children[0]);
        size_t begin = index_of(item.while_word);
        size_t end = index_of(item.paren_end);
        Text text = read_text(begin, end, item.lambdas);
        add(depth, Kind::Repeat, text.text, body.braced ? 0 : '~', at);
        add_lambdas(depth + 1, text);
        size_t inside = at + 1;
        if (body.braced) {
            size_t open = index_of(body.open_brace);
            add_crossing_comments(depth + 1, inside, open);
            inside = open;
        }
        at = inside;
        add_body(depth, body);
        add_crossing_comments(depth + 1, at, begin);
        size_t semicolon = skip_comments(end);
        expect(semicolon, ";", "no semicolon where one is expected");
        add_crossing_comments(depth, end, semicolon);
        at = semicolon + 1;
    }

    // kernel.md, 5.3: braces belong to the head only if nothing but comments stands before them.
    Item with_braces_after(size_t head_end, const Item& body) const {
        if (!body.braced || !starts_attribute(skip_comments(head_end))) return body;
        Item block = body;
        block.shape = Shape::Plain;
        block.is_statement = true;
        Item out;
        out.shape = Shape::Body;
        out.begin = body.begin;
        out.end = body.end;
        out.children.push_back(std::move(block));
        return out;
    }

    size_t find_head_end(const Item& item) const {
        if (item.paren_end != Item::NONE) return index_of(item.paren_end);
        size_t after = skip_comments(at + 1);
        if (is(after, "!") || is(after, "not")) after = skip_comments(after + 1);
        if (is(after, "consteval")) return after + 1;
        const Item& body = item.children[0];
        return index_of(body.braced ? body.open_brace : body.begin);
    }

    // Comments that crossed the else in front of an elif.
    struct Held {
        std::vector<Line> lines = {}; // written already, below the body before the else
        std::vector<size_t> tokens = {};
    };
    void add_held(int depth, Held& held) {
        for (Line& line : held.lines) {
            line.depth = depth;
            line.blank = line.blank && lines.back().depth >= depth;
            lines.push_back(std::move(line));
        }
        for (size_t i : held.tokens) add_note(depth, i);
    }

    // Where the statement under a head without braces ends, C++ has no token that keeps a comment inside. One that stood
    // before the ';' is behind it in the generated file, so it follows the whole construct.
    void release_notes(int depth) {
        for (size_t i = lines.size(); i > 0 && lines[i - 1].is(Kind::Note) && lines[i - 1].depth == depth + 1; i--) {
            lines[i - 1].depth = depth;
        }
    }

    void build_head(int depth, Kind kind, const Item& item, Held held) {
        expect(at, info(kind == Kind::Elif ? Kind::If : kind).prints, "a keyword from a macro");
        size_t head_end = find_head_end(item);
        const Item body = with_braces_after(head_end, item.children[0]);
        Text text = read_text(at + 1, head_end, item.lambdas);
        add(depth, kind, text.text, body.braced ? 0 : '~', kind == Kind::Elif ? Item::NONE : at);
        add_lambdas(depth + 1, text);
        add_held(depth + 1, held);
        if (body.braced) {
            size_t open = index_of(body.open_brace);
            add_crossing_comments(depth + 1, text.end, open);
            at = open;
        } else {
            at = text.end;
        }
        add_body(depth, body);
        if (item.children.size() > 1) add_else(depth, body, item.children[1]);
        else if (!body.braced) release_notes(depth);
    }

    void add_else(int depth, const Item& then, const Item& otherwise) {
        size_t word = skip_comments(at);
        expect(word, "else", is_directive(word) ? "a directive before else" : "an else from a macro");
        Held held;
        if (!then.braced) {
            // Only comments on the line where the body ends stay in it.
            size_t first = lines.size();
            while (first > 0 && lines[first - 1].is(Kind::Note) && lines[first - 1].depth == depth + 1) first--;
            while (first < lines.size() && lines[first].flag == '<') first++;
            held.lines.assign(lines.begin() + long(first), lines.end());
            lines.resize(first);
            while (held.lines.empty() && at < word && can_stand_behind(at)) add_note(depth + 1, at++);
        }
        for (size_t i = at; i < word; i++) held.tokens.push_back(i);
        at = word + 1;
        const Item body = with_braces_after(at, otherwise);
        const Item* only = !body.braced && body.children.size() == 1 ? &body.children[0] : nullptr;
        size_t next = skip_comments(at);
        if (only && only->kind == Kind::If && only->shape == Shape::Plain && is(next, "if")) {
            for (size_t i = at; i < next; i++) held.tokens.push_back(i);
            at = next;
            return build_head(depth, Kind::Elif, *only, std::move(held));
        }
        add(depth, Kind::Else, "", body.braced ? 0 : '~');
        add_held(depth + 1, held);
        if (body.braced) {
            size_t open = index_of(body.open_brace);
            add_crossing_comments(depth + 1, at, open);
            at = open;
        }
        add_body(depth, body);
        if (!body.braced) release_notes(depth);
    }

    void add_body(int depth, const Item& body) {
        if (body.braced) return add_braced_body(depth, body);
        if (body.children.empty()) throw Mismatch("a body from an included file");
        // A line of its own for such a call would be a second statement under the head.
        size_t first = skip_trivia(at);
        size_t begin = index_of(body.children[0].begin);
        if (first < begin) {
            bool pragma = is(first, "_Pragma") || pragma_calls.count(first);
            bool alone = calls.count(first) && what_follows(body.children[0]) == Before::Keyword;
            if (pragma || alone) throw Mismatch("a macro call before the statement of a head without braces");
        }
        for (const Item& child : body.children) add_item(depth + 1, child);
    }

    void add_braced_body(int depth, const Item& body) {
        if (!body.braced) throw Mismatch("a brace from a macro");
        expect(at, "{", "a brace that is not a plain one");
        at++;
        for (const Item& child : body.children) add_item(depth + 1, child);
        close_frame(depth, body.close_brace);
    }

    void add_handlers(int depth, const Item& item) {
        for (size_t i = 1; i < item.children.size(); i++) {
            const Item& body = item.children[i];
            size_t word = skip_comments(at);
            expect(word, "catch", is_directive(word) ? "a directive before catch" : "a keyword from a macro");
            std::vector<size_t> held;
            for (size_t k = at; k < word; k++) held.push_back(k);
            size_t open = index_of(body.open_brace);
            Text text = read_text(word + 1, open);
            add(depth, Kind::Catch, text.text);
            for (size_t k : held) add_note(depth + 1, k);
            add_crossing_comments(depth + 1, text.end, open);
            at = open;
            add_braced_body(depth, body);
        }
    }
};

} // namespace

Unit build_unit(const std::string& path, const std::string& source, const Outline& outline) {
    Builder builder(source, outline);
    for (const Item& item : outline.items) builder.add_item(0, item);
    builder.add_leftover(0, builder.tokens.size());
    return {path, std::move(builder.lines)};
}

} // namespace atto2
