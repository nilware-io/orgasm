#include "tokens.h"
#include <algorithm>
#include <array>

namespace atto2 {

namespace {

bool is_blank(char c) { return c == ' ' || c == '\t' || c == '\v' || c == '\f' || c == '\0'; }
bool is_digit(char c) { return c >= '0' && c <= '9'; }
bool is_word(char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || is_digit(c) || c == '_' || (c & 0x80);
}

// The length of the splice at `at`: a backslash, blanks and a line end. 0 if there is none.
size_t splice_length(std::string_view text, size_t at) {
    if (at >= text.size() || text[at] != '\\') return 0;
    size_t end = at + 1;
    while (end < text.size() && is_blank(text[end])) end++;
    return end < text.size() && text[end] == '\n' ? end + 1 - at : 0;
}

// Reads characters as if splices were not there.
struct Reader {
    std::string_view text;
    size_t pos;

    void skip_splices() {
        while (size_t n = splice_length(text, pos)) pos += n;
    }
    char peek() {
        skip_splices();
        return pos < text.size() ? text[pos] : '\n';
    }
    bool eof() {
        skip_splices();
        return pos >= text.size();
    }
    void advance() {
        skip_splices();
        pos++;
    }
    bool take(std::string_view word) {
        Reader copy = *this;
        for (char c : word) {
            if (copy.eof() || copy.peek() != c) return false;
            copy.advance();
        }
        pos = copy.pos;
        return true;
    }
};

// \u1234, \U12345678, \u{12} and \N{NAME} are letters of an identifier.
bool take_universal_character(Reader& in) {
    Reader copy = in;
    if (copy.peek() != '\\') return false;
    copy.advance();
    char kind = copy.peek();
    if (kind != 'u' && kind != 'U' && kind != 'N') return false;
    copy.advance();
    if (copy.peek() == '{') {
        while (copy.peek() != '}' && copy.peek() != '\n') copy.advance();
        if (copy.peek() != '}') return false;
        copy.advance();
        in = copy;
        return true;
    }
    if (kind == 'N') return false;
    for (int i = 0; i < (kind == 'u' ? 4 : 8); i++) {
        if (!isxdigit((unsigned char)copy.peek())) return false;
        copy.advance();
    }
    in = copy;
    return true;
}

void take_word(Reader& in) {
    while (is_word(in.peek()) || in.peek() == '$' || take_universal_character(in)) {
        if (is_word(in.peek()) || in.peek() == '$') in.advance();
    }
}

void take_literal_suffix(Reader& in, bool is_string) {
    char c = in.peek();
    if (c == '_' || (c & 0x80)) return take_word(in);
    if (!is_string || c != 's') return;
    Reader copy = in;
    take_word(copy);
    Reader word = in;
    if (word.take("sv") && word.pos == copy.pos) { in = copy; return; }
    word = in;
    if (word.take("s") && word.pos == copy.pos) in = copy;
}

// The end of a string or character literal whose quote is next. False if the line ends first.
bool take_quoted(Reader& in) {
    char quote = in.peek();
    in.advance();
    while (in.peek() != quote) {
        if (in.peek() == '\\') in.advance();
        if (in.peek() == '\n') return false;
        in.advance();
    }
    in.advance();
    return true;
}

bool take_raw_string(Reader& in) {
    size_t quote = in.pos;
    size_t open = in.text.find('(', quote);
    if (open == std::string_view::npos) return false;
    std::string close = ")" + std::string(in.text.substr(quote + 1, open - quote - 1)) + "\"";
    size_t end = in.text.find(close, open);
    if (end == std::string_view::npos) return false;
    in.pos = end + close.size();
    return true;
}

constexpr std::array PUNCTUATION = {
    "%:%:", "...", "<=>", "->*", "<<=", ">>=", "<:", ":>", "<%", "%>", "%:", "::", "->", "++", "--", "<<", ">>",
    "<=", ">=", "==", "!=", "&&", "||", "+=", "-=", "*=", "/=", "%=", "^=", "&=", "|=", ".*", "##",
};

void take_punctuation(Reader& in) {
    Reader digraph = in;
    if (digraph.take("<::") && digraph.peek() != ':' && digraph.peek() != '>') {
        in.advance();
        return;
    }
    for (std::string_view p : PUNCTUATION) {
        if (in.take(p)) return;
    }
    in.advance();
}

size_t comment_end(std::string_view text, size_t at) {
    if (text[at + 1] == '*') {
        size_t end = text.find("*/", at + 2);
        return end == std::string_view::npos ? text.size() : end + 2;
    }
    while (at < text.size() && text[at] != '\n') {
        size_t n = splice_length(text, at);
        at += n ? n : 1;
    }
    return at;
}

bool starts_comment(std::string_view text, size_t at) {
    return text.substr(at, 2) == "//" || text.substr(at, 2) == "/*";
}

size_t trim_end(std::string_view text, size_t begin, size_t end) {
    while (end > begin && (is_blank(text[end - 1]) || text[end - 1] == '\n')) end--;
    return end;
}

// Where the line after a directive starts, comments behind the directive included in the directive's line.
size_t after_directive_line(std::string_view text, size_t end) {
    while (end < text.size()) {
        if (text[end] == '\n') return end + 1;
        if (starts_comment(text, end)) end = comment_end(text, end);
        else end += std::max<size_t>(splice_length(text, end), 1);
    }
    return end;
}

// The '#' that starts a directive at `at`, blanks and comments before it skipped, or npos.
size_t find_hash(std::string_view text, size_t at) {
    while (at < text.size()) {
        if (is_blank(text[at])) at++;
        else if (size_t n = splice_length(text, at)) at += n;
        else if (text.substr(at, 2) == "/*") at = comment_end(text, at);
        else break;
    }
    bool hash = at < text.size() && (text[at] == '#' || text.substr(at, 2) == "%:");
    return hash ? at : std::string_view::npos;
}

std::string_view directive_name(std::string_view text, size_t hash) {
    size_t at = hash + (text[hash] == '#' ? 1 : 2);
    while (at < text.size() && is_blank(text[at])) at++;
    size_t end = at;
    while (end < text.size() && is_word(text[end])) end++;
    return text.substr(at, end - at);
}

} // namespace

size_t skip_space(std::string_view text, size_t at) {
    while (at < text.size()) {
        if (is_blank(text[at]) || text[at] == '\n') at++;
        else if (size_t n = splice_length(text, at)) at += n;
        else break;
    }
    return at;
}

Token next_token(std::string_view text, size_t at) {
    if (starts_comment(text, at)) return {TokenKind::Comment, at, comment_end(text, at)};
    Reader in{text, at};
    auto done = [&](TokenKind kind) { return Token{kind, at, in.pos}; };
    auto rest_of_line = [&] {
        size_t end = at;
        while (end < text.size() && text[end] != '\n') end += std::max<size_t>(splice_length(text, end), 1);
        return Token{TokenKind::Unknown, at, std::max(trim_end(text, at, end), at + 1)};
    };
    for (std::string_view prefix : {"u8R\"", "uR\"", "UR\"", "LR\"", "R\""}) {
        Reader raw = in;
        if (!raw.take(prefix)) continue;
        raw.pos--;
        if (!take_raw_string(raw)) continue;
        in = raw;
        take_literal_suffix(in, true);
        return done(TokenKind::String);
    }
    for (std::string_view prefix : {"u8", "u", "U", "L", ""}) {
        Reader literal = in;
        if (!literal.take(prefix)) continue;
        char quote = literal.peek();
        if (quote != '"' && quote != '\'') continue;
        in = literal;
        if (!take_quoted(in)) return rest_of_line();
        take_literal_suffix(in, quote == '"');
        return done(quote == '"' ? TokenKind::String : TokenKind::Character);
    }
    char c = in.peek();
    Reader second = in;
    second.advance();
    if (is_digit(c) || (c == '.' && is_digit(second.peek()))) {
        while (true) {
            char x = in.peek();
            Reader after = in;
            after.advance();
            if ((x == 'e' || x == 'E' || x == 'p' || x == 'P') && (after.peek() == '+' || after.peek() == '-')) {
                after.advance();
                in = after;
            } else if (is_word(x) || x == '.') {
                in = after;
            } else if (x == '\'' && is_word(after.peek())) {
                after.advance();
                in = after;
            } else {
                return done(TokenKind::Number);
            }
        }
    }
    if (is_word(c) || c == '$' || Reader(in).peek() == '\\') {
        size_t start = in.pos;
        take_word(in);
        if (in.pos != start) return done(TokenKind::Identifier);
        in.advance();
        return done(TokenKind::Unknown);
    }
    take_punctuation(in);
    return done(TokenKind::Punctuation);
}

size_t directive_end(std::string_view text, size_t hash) {
    std::string_view name = directive_name(text, hash);
    bool whole_line = name == "error" || name == "warning";
    bool header = name == "include" || name == "include_next" || name == "import" || name == "embed";
    size_t at = name.empty() ? hash + (text[hash] == '#' ? 1 : 2) : name.data() + name.size() - text.data();
    size_t last = at;
    while (at < text.size() && text[at] != '\n') {
        if (size_t n = splice_length(text, at)) { at += n; continue; }
        if (is_blank(text[at])) { at++; continue; }
        if (whole_line) { last = ++at; continue; }
        if (starts_comment(text, at)) { at = comment_end(text, at); continue; }
        if (header && text[at] == '<') {
            size_t close = text.find_first_of(">\n", at);
            if (close != std::string_view::npos && text[close] == '>') { at = last = close + 1; header = false; continue; }
        }
        header = false;
        at = last = next_token(text, at).end;
    }
    return last;
}

std::vector<Token> tokenize(std::string_view text) {
    std::vector<Token> tokens;
    for (size_t at = skip_space(text, 0); at < text.size(); at = skip_space(text, at)) {
        tokens.push_back(next_token(text, at));
        at = tokens.back().end;
    }
    return tokens;
}

std::vector<Token> tokenize_file(std::string_view text, const std::vector<Span>& inactive) {
    std::vector<Token> tokens;
    auto region = inactive.begin();
    bool line_start = true;
    size_t at = 0;
    while (at < text.size()) {
        if (region != inactive.end() && at >= region->begin) {
            size_t begin = std::min(skip_space(text, region->begin), region->end);
            size_t end = trim_end(text, begin, region->end);
            if (begin < end) tokens.push_back({TokenKind::Inactive, begin, end});
            at = region->end;
            line_start = true;
            ++region;
            continue;
        }
        if (text[at] == '\n') { line_start = true; at++; continue; }
        if (is_blank(text[at])) { at++; continue; }
        if (size_t n = splice_length(text, at)) { at += n; continue; }
        if (line_start && (text[at] == '#' || text.substr(at, 2) == "%:")) {
            tokens.push_back({TokenKind::Directive, at, directive_end(text, at)});
            line_start = false;
        } else {
            tokens.push_back(next_token(text, at));
            if (tokens.back().kind != TokenKind::Comment) line_start = false;
        }
        at = tokens.back().end;
    }
    return tokens;
}

std::vector<Span> inactive_regions(std::string_view text, const std::vector<Span>& skipped) {
    std::vector<Span> regions;
    for (const Span& span : skipped) {
        size_t hash = find_hash(text, span.begin);
        if (hash == std::string_view::npos) continue;
        size_t begin = after_directive_line(text, directive_end(text, hash));
        size_t at = begin;
        int depth = 0;
        bool line_start = true;
        while (at < text.size()) {
            if (text[at] == '\n') { line_start = true; at++; continue; }
            if (is_blank(text[at])) { at++; continue; }
            if (size_t n = splice_length(text, at)) { at += n; continue; }
            if (line_start && (text[at] == '#' || text.substr(at, 2) == "%:")) {
                std::string_view name = directive_name(text, at);
                bool opens = name == "if" || name == "ifdef" || name == "ifndef";
                bool branch = name == "elif" || name == "elifdef" || name == "elifndef" || name == "else";
                if (depth == 0 && (branch || name == "endif")) {
                    regions.push_back({begin, at});
                    size_t next = after_directive_line(text, directive_end(text, at));
                    if (name == "endif" || next >= span.end) break;
                    begin = at = next;
                    continue;
                }
                if (opens) depth++;
                if (name == "endif") depth--;
                at = directive_end(text, at);
                line_start = false;
                continue;
            }
            Token token = next_token(text, at);
            if (token.kind != TokenKind::Comment) line_start = false;
            at = token.end;
        }
    }
    std::sort(regions.begin(), regions.end(), [](const Span& a, const Span& b) { return a.begin < b.begin; });
    return regions;
}

std::string token_text(std::string_view text, const Token& token) {
    std::string_view source = text.substr(token.begin, token.end - token.begin);
    bool raw_string = token.kind == TokenKind::String && source.find("R\"") < 3 && source.find('(') != source.npos;
    if (token.is_trivia() || raw_string || source.find('\n') == source.npos) return std::string(source);
    std::string out;
    for (size_t i = 0; i < source.size();) {
        if (size_t n = splice_length(source, i)) i += n;
        else out += source[i++];
    }
    return out;
}

size_t count_tokens(std::string_view text) {
    size_t n = 0;
    for (const Token& token : tokenize(text)) n += token.kind != TokenKind::Comment;
    return n;
}

} // namespace atto2
