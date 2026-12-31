#include "kernel.h"
#include "tokens.h"
#include <algorithm>
#include <array>

namespace atto2 {

namespace {

constexpr std::array<KindInfo, 39> KINDS = {{
    {"var", "", "", false, true, true},
    {"let", "", "", false, true, true},
    {"use", "", "", false, false, true},
    {"decl", "", "", false, true, true},
    {"fn", "", "", true, true, true},
    {"type", "", ",", true, false, true},
    {"tail", "", "", false, false, true},
    {"val", "", "", false, false, true},
    {"access", "", "", false, false, true},
    {"ns", "", "", true, false, true},
    {"mod", "", "", false, false, true},
    {"do", "", "", false, true, true},
    {"nop", "", "", false, false, false},
    {"return", "return", "", false, true, true},
    {"co_return", "co_return", "", false, true, true},
    {"break", "break", "", false, false, false},
    {"continue", "continue", "", false, false, false},
    {"goto", "goto", "", false, false, true},
    {"label", "", "", false, false, true},
    {"case", "case", "", false, false, true},
    {"default", "default", "", false, false, false},
    {"attr", "", "", false, false, true},
    {"block", "", "", true, false, false},
    {"if", "if", "~", true, true, true},
    {"elif", "else if", "~", true, true, true},
    {"else", "else", "~", true, false, false},
    {"for", "for", "~", true, true, true},
    {"while", "while", "~", true, true, true},
    {"switch", "switch", "~", true, true, true},
    {"repeat", "", "~", true, true, true},
    {"try", "try", "", true, false, false},
    {"catch", "catch", "", true, false, true},
    {"include", "#include", "", false, false, true},
    {"pp", "", "", false, false, true},
    {"off", "", "", false, false, true},
    {"note", "", "<", false, false, true},
    {"lam", "", "", true, false, false},
    {"mac", "", "+~", false, false, true},
    {"raw", "", "", false, false, true},
}};

bool is_id_letter(char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z'); }

// Never blank: before the first child of a frame, and before the lines that stand on another line's text.
bool may_follow_blank(const std::vector<Line>& before, const Line& line) {
    if (before.empty() || line.is_dependent() || line.is(Kind::Lam) || line.flag == '<') return false;
    return before.back().depth >= line.depth;
}

bool is_marker_kind(Kind kind) {
    switch (kind) {
    case Kind::Note: case Kind::Pp: case Kind::Include: case Kind::Off: case Kind::Attr: case Kind::Label:
    case Kind::Case: case Kind::Default:
        return true;
    default:
        return false;
    }
}

bool cannot_be_owned(Kind kind) {
    switch (kind) {
    case Kind::Var: case Kind::Fn: case Kind::Ns: case Kind::Val: case Kind::Access: case Kind::Mod: return true;
    default: return false;
    }
}

struct Checker {
    const std::vector<Line>& lines;
    std::vector<KernelError> errors = {};

    void error(size_t i, const std::string& message) { errors.emplace_back(lines[i].number, message); }

    bool has_word(const Line& line, std::string_view word) {
        for (const Token& token : tokenize(line.text)) {
            if (token_text(line.text, token) == word) return true;
        }
        return false;
    }

    // An enum can get its keyword from a macro: MY_ENUM(color) { red, green }; Without Clang only a class can be told.
    bool may_be_enum(const Line& line) {
        int nesting = 0;
        std::string before;
        for (const Token& token : tokenize(line.text)) {
            std::string word = token_text(line.text, token);
            nesting += (word == "(" || word == "[") - (word == ")" || word == "]");
            bool class_key = word == "class" || word == "struct" || word == "union";
            if (nesting == 0 && class_key && before != "enum") return false;
            if (token.kind != TokenKind::Comment) before = word;
        }
        return true;
    }

    bool fits_partner(const Line& line, const Line& partner) {
        switch (line.kind) {
        case Kind::Else: case Kind::Elif: return partner.is(Kind::If) || partner.is(Kind::Elif);
        case Kind::Catch:
            return partner.is(Kind::Try) || partner.is(Kind::Catch) || (partner.is(Kind::Fn) && has_word(partner, "try"));
        case Kind::Tail: return partner.is(Kind::Type);
        default: return true;
        }
    }

    // Whether an else after the owner of lines[begin, end) would attach to a statement inside it.
    bool ends_in_open_if(size_t begin, size_t end) {
        size_t last = end;
        for (size_t i = begin; i < end; i = subtree_end(lines, i)) {
            if (!is_marker_kind(lines[i].kind) && !lines[i].is(Kind::Lam)) last = i;
        }
        if (last == end) return false;
        const Line& line = lines[last];
        if (line.is(Kind::If) || line.is(Kind::Elif)) return true;
        bool open = line.flag == '~' && !line.is(Kind::Repeat);
        return open && ends_in_open_if(last + 1, subtree_end(lines, last));
    }

    void check_owned(size_t owner, size_t begin, size_t end) {
        int statements = 0;
        size_t last = end;
        for (size_t i = begin; i < end; i = subtree_end(lines, i)) {
            const Line& line = lines[i];
            if (line.is(Kind::Note)) continue;
            last = i;
            if (is_marker_kind(line.kind) || line.is_dependent() || line.is(Kind::Lam)) continue;
            statements++;
            if (cannot_be_owned(line.kind)) error(i, std::string(info(line.kind).name) + " cannot stand under ~");
        }
        if (statements != 1) error(owner, "~ owns " + std::to_string(statements) + " statements, needs 1");
        else if (is_marker_kind(lines[last].kind)) error(last, "nothing follows this line");
    }

    void check_markers(size_t i) {
        const Line& line = lines[i];
        if (!line.opens_lambdas()) return;
        size_t lambdas = 0;
        for (size_t j = i + 1; j < subtree_end(lines, i); j = subtree_end(lines, j)) lambdas += lines[j].is(Kind::Lam);
        std::vector<size_t> markers = find_markers(line.text);
        if (lambdas == markers.size()) return;
        // The source itself may hold { ... } as a macro argument; no lambda is opened then.
        bool from_source = lambdas == 0 && std::all_of(markers.begin(), markers.end(), [&](size_t at) {
            while (at > 0 && line.text[at - 1] == ' ') at--;
            return at > 0 && std::string_view("(,{").find(line.text[at - 1]) != std::string_view::npos;
        });
        if (!from_source) {
            error(i, std::to_string(markers.size()) + " markers {...} but " + std::to_string(lambdas) + " lam lines");
        }
    }

    void check_siblings(size_t begin, size_t end, const Line* parent) {
        const Line* previous = nullptr;
        size_t previous_index = begin;
        bool ordinary = false;
        bool in_enum = parent && parent->is(Kind::Type) && may_be_enum(*parent);
        for (size_t i = begin; i < end; i = subtree_end(lines, i)) {
            const Line& line = lines[i];
            size_t child_end = subtree_end(lines, i);
            if (line.is_dependent() && (!previous || !fits_partner(line, *previous))) {
                error(i, std::string(info(line.kind).name) + " without its partner before it");
            } else if ((line.is(Kind::Else) || line.is(Kind::Elif)) && previous->flag == '~' &&
                       ends_in_open_if(previous_index + 1, i)) {
                error(i, "in C++ this else belongs to the inner if");
            }
            if (line.is(Kind::Lam) && (!parent || !parent->opens_lambdas() || ordinary)) {
                error(i, "lam stands only before the other children of a line that has lambdas");
            }
            if (!line.is(Kind::Lam)) ordinary = true;
            if (line.is(Kind::Val) && !in_enum) error(i, "val outside an enum");
            if (line.flag == '<') {
                bool after_line_comment = i > 0 && lines[i - 1].is(Kind::Note) && lines[i - 1].text.starts_with("//");
                if (i == 0) error(i, "note< has no line to stand on");
                if (after_line_comment) error(i, "note< cannot stand after a // comment");
            }
            for (size_t j = i + 1; j < child_end; j = subtree_end(lines, j)) {
                if (!line.is_frame() && !(lines[j].is(Kind::Lam) && line.opens_lambdas())) {
                    error(j, std::string(info(line.kind).name) + " cannot have this child");
                }
            }
            check_markers(i);
            check_siblings(i + 1, child_end, &line);
            if (line.flag == '~') check_owned(i, i + 1, child_end);
            previous = &line;
            previous_index = i;
        }
    }
};

} // namespace

const KindInfo& info(Kind kind) { return KINDS[size_t(kind)]; }

bool find_kind(std::string_view name, Kind& kind) {
    for (size_t i = 0; i < KINDS.size(); i++) {
        if (KINDS[i].name == name) { kind = Kind(i); return true; }
    }
    return false;
}

std::string normalise(std::string_view text) {
    if (text.starts_with("\xEF\xBB\xBF")) text.remove_prefix(3);
    std::string out;
    out.reserve(text.size());
    for (size_t i = 0; i < text.size(); i++) {
        if (text[i] != '\r') { out += text[i]; continue; }
        out += '\n';
        if (i + 1 < text.size() && text[i + 1] == '\n') i++;
    }
    return out;
}

Unit parse_unit(std::string_view source) {
    std::string normal = normalise(source);
    std::string_view text = normal;
    Unit unit;
    bool blank = false;
    int number = 0;
    while (!text.empty()) {
        size_t end = std::min(text.find('\n'), text.size());
        std::string_view line = text.substr(0, end);
        text.remove_prefix(std::min(end + 1, text.size()));
        number++;
        if (number == 1) {
            if (line != "atto kernel 2") throw KernelError(1, "the first line must be 'atto kernel 2'");
            continue;
        }
        if (number == 2) {
            if (!line.starts_with("unit ")) throw KernelError(2, "the second line must be 'unit <path>'");
            unit.path = line.substr(5);
            continue;
        }
        if (line.empty()) { blank = true; continue; }
        size_t spaces = std::min(line.find_first_not_of(' '), line.size());
        std::string_view rest = line.substr(spaces);
        if (rest.starts_with("|=") || rest == "|" || rest.starts_with("| ")) {
            if (unit.lines.empty()) throw KernelError(number, "a continuation needs a line before it");
            std::string& before = unit.lines.back().text;
            before += rest.starts_with("|=") ? EXACT : '\n';
            before += rest.substr(std::min<size_t>(2, rest.size()));
            blank = false;
            continue;
        }
        size_t word = 0;
        while (word < rest.size() && ((rest[word] >= 'a' && rest[word] <= 'z') || rest[word] == '_')) word++;
        Line out;
        out.number = number;
        if (word == 0) throw KernelError(number, "not a kernel line");
        if (!find_kind(rest.substr(0, word), out.kind)) {
            throw KernelError(number, "unknown kind '" + std::string(rest.substr(0, word)) + "'");
        }
        if (spaces % 2) throw KernelError(number, "indent is not a multiple of two spaces");
        out.depth = int(spaces / 2);
        size_t at = word;
        if (at < rest.size() && std::string_view("~+,<").find(rest[at]) != std::string_view::npos) out.flag = rest[at++];
        if (at < rest.size() && rest[at] == '@') {
            size_t id = ++at;
            while (at < rest.size() && is_id_letter(rest[at])) at++;
            out.id = rest.substr(id, at - id);
            if (out.id.size() < 4) throw KernelError(number, "an id has at least 4 characters");
        }
        if (at < rest.size() && rest[at] != ' ') throw KernelError(number, "not a kernel line");
        if (at < rest.size()) out.text = rest.substr(at + 1);
        if (out.flag && info(out.kind).flags.find(out.flag) == std::string_view::npos) {
            throw KernelError(number, std::string(info(out.kind).name) + " has no flag '" + out.flag + "'");
        }
        int deepest = unit.lines.empty() ? 0 : unit.lines.back().depth + 1;
        if (out.depth > deepest) throw KernelError(number, "depth grows by more than one");
        out.blank = blank && may_follow_blank(unit.lines, out);
        blank = false;
        unit.lines.push_back(std::move(out));
    }
    if (number < 2) throw KernelError(number + 1, "the file head is missing");
    return unit;
}

std::string print_unit(const Unit& unit) {
    std::string out = "atto kernel 2\nunit " + unit.path + "\n\n";
    for (const Line& line : unit.lines) {
        std::string indent(size_t(line.depth) * 2, ' ');
        if (line.blank) out += '\n';
        out += indent;
        out += info(line.kind).name;
        if (line.flag) out += line.flag;
        if (!line.id.empty()) out += "@" + line.id;
        if (!line.text.empty()) out += ' ';
        for (char c : line.text) {
            if (c == '\n') out += "\n" + indent + "| ";
            else if (c == EXACT) out += "\n" + indent + "|=";
            else out += c;
        }
        out += '\n';
    }
    return out;
}

size_t subtree_end(const std::vector<Line>& lines, size_t i) {
    size_t end = i + 1;
    while (end < lines.size() && lines[end].depth > lines[i].depth) end++;
    return end;
}

std::vector<size_t> find_markers(const std::string& text) {
    std::vector<size_t> found;
    if (text.find("...") == std::string::npos) return found;
    std::string source = text;
    std::replace(source.begin(), source.end(), EXACT, '\n');
    std::vector<Token> tokens = tokenize(source);
    for (size_t i = 0; i + 2 < tokens.size(); i++) {
        std::string_view view = source;
        auto is = [&](size_t k, std::string_view word) {
            return view.substr(tokens[k].begin, tokens[k].end - tokens[k].begin) == word;
        };
        if (is(i, "{") && is(i + 1, "...") && is(i + 2, "}")) found.push_back(tokens[i].begin);
    }
    return found;
}

bool check_item(const std::vector<Line>& lines, size_t i) {
    Checker checker{lines};
    checker.check_siblings(i, lines.size(), nullptr);
    return checker.errors.empty();
}

std::vector<KernelError> check_lines(const Unit& unit) {
    Checker checker{unit.lines};
    std::vector<std::pair<std::string, int>> ids;
    for (const Line& line : unit.lines) {
        if (!info(line.kind).text && !line.text.empty()) {
            checker.errors.emplace_back(line.number, std::string(info(line.kind).name) + " has no text");
        }
        if (!line.id.empty()) ids.emplace_back(line.id, line.number);
    }
    std::sort(ids.begin(), ids.end());
    for (size_t i = 1; i < ids.size(); i++) {
        if (ids[i].first == ids[i - 1].first) {
            checker.errors.emplace_back(ids[i].second, "id " + ids[i].first + " is used twice");
        }
    }
    checker.check_siblings(0, unit.lines.size(), nullptr);
    return std::move(checker.errors);
}

} // namespace atto2
