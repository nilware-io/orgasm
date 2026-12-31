#include "gen.h"
#include "tokens.h"
#include <algorithm>

namespace atto2 {

namespace {

bool holds_plain_cpp(Kind kind) {
    switch (kind) {
    case Kind::Note: case Kind::Pp: case Kind::Include: case Kind::Raw: case Kind::Off: return false;
    default: return true;
    }
}

struct Generator {
    const std::vector<Line>& lines;
    std::string out = {};

    void start_line(int columns, bool blank = false) {
        if (blank) out += '\n';
        if (!out.empty()) out += '\n';
        out.append(size_t(columns), ' ');
    }

    void put(std::string_view text, int depth, std::string_view before_line_end = "") {
        for (char c : text) {
            if (c == '\n') {
                out += before_line_end;
                start_line(depth * 2 + 4);
            } else {
                out += c == EXACT ? '\n' : c;
            }
        }
    }

    // 1.6: "$$" in an identifier is the C++ character '$'.
    std::string cpp_text(const Line& line) {
        if (!holds_plain_cpp(line.kind) || line.text.find('$') == std::string::npos) return line.text;
        std::string source = line.text;
        std::replace(source.begin(), source.end(), EXACT, '\n');
        std::string text;
        size_t done = 0;
        for (const Token& token : tokenize(source)) {
            if (token.kind != TokenKind::Identifier) continue;
            text += line.text.substr(done, token.begin - done);
            for (size_t i = token.begin; i < token.end; i++) {
                if (line.text[i] == '$' && (i + 1 >= token.end || line.text[++i] != '$')) {
                    throw KernelError(line.number, "a single $ belongs to the surface, not to the kernel");
                }
                text += line.text[i];
            }
            done = token.end;
        }
        return text + line.text.substr(done);
    }

    // Prints a text with its lambdas opened. Returns the first child that is not a lam.
    size_t put_text(size_t i, std::string_view before, std::string_view after) {
        const Line& line = lines[i];
        std::string text = cpp_text(line);
        out += before;
        if (!before.empty() && before.back() != ' ' && !text.empty()) out += ' ';
        size_t child = i + 1;
        size_t done = 0;
        if (child < lines.size() && lines[child].depth > line.depth && lines[child].is(Kind::Lam)) {
            for (size_t marker : find_markers(text)) {
                put(std::string_view(text).substr(done, marker + 1 - done), line.depth);
                size_t end = subtree_end(lines, child);
                put_lines(child + 1, end);
                start_line((line.depth + 1) * 2);
                out += '}';
                child = end;
                done = marker + 5;
            }
        }
        put(std::string_view(text).substr(done), line.depth);
        out += after;
        return child;
    }

    void put_lines(size_t begin, size_t end) {
        for (size_t i = begin; i < end; i = subtree_end(lines, i)) put_line(i);
    }

    void put_line(size_t i) {
        const Line& line = lines[i];
        int depth = line.depth;
        std::string_view prints = info(line.kind).prints;
        size_t end = subtree_end(lines, i);
        switch (line.kind) {
        case Kind::Tail: return;
        case Kind::Note:
            if (line.flag == '<') out += ' ';
            else start_line(depth * 2, line.blank);
            put(line.text, depth);
            return;
        case Kind::Pp: case Kind::Include:
            start_line(0, line.blank);
            if (line.is(Kind::Include)) out += "#include ";
            put(line.text, depth, " \\");
            return;
        case Kind::Var: case Kind::Let: case Kind::Use: case Kind::Decl: case Kind::Mod: case Kind::Do: case Kind::Nop:
        case Kind::Return: case Kind::CoReturn: case Kind::Break: case Kind::Continue: case Kind::Goto:
            start_line(depth * 2, line.blank);
            put_text(i, prints, ";");
            return;
        case Kind::Access: case Kind::Label: case Kind::Case: case Kind::Default:
            start_line(depth * 2, line.blank);
            put_text(i, prints, ":");
            return;
        case Kind::Val:
            start_line(depth * 2, line.blank);
            put_text(i, "", comma_follows(i) ? "," : "");
            return;
        case Kind::Off: case Kind::Raw: case Kind::Attr:
            start_line(depth * 2, line.blank);
            put_text(i, "", "");
            return;
        case Kind::Mac:
            if (line.flag) break;
            start_line(depth * 2, line.blank);
            put_text(i, "", "");
            return;
        default: break;
        }
        start_line(depth * 2, line.blank);
        bool braces = line.flag != '~';
        if (line.is(Kind::Repeat)) {
            size_t child = i + 1;
            while (child < end && lines[child].is(Kind::Lam)) child = subtree_end(lines, child);
            out += braces ? "do {" : "do";
            put_lines(child, end);
            start_line(depth * 2);
            put_text(i, braces ? "} " : "", ";");
            return;
        }
        std::string_view open = !braces ? "" : line.text.empty() && prints.empty() ? "{" : " {";
        put_lines(put_text(i, prints, open), end);
        if (!braces) return;
        start_line(depth * 2);
        out += '}';
        if (!line.is(Kind::Type)) return;
        if (end < lines.size() && lines[end].is(Kind::Tail) && lines[end].depth == line.depth) put_text(end, " ", "");
        out += ';';
    }

    bool comma_follows(size_t i) {
        size_t next = i + 1;
        while (next < lines.size() && lines[next].depth >= lines[i].depth) {
            if (lines[next].is(Kind::Val) && lines[next].depth == lines[i].depth) return true;
            next++;
        }
        size_t parent = i;
        while (parent > 0 && lines[parent].depth >= lines[i].depth) parent--;
        return lines[parent].flag == ',';
    }
};

} // namespace

std::string generate(const Unit& unit) {
    Generator generator{unit.lines};
    generator.put_lines(0, unit.lines.size());
    if (!generator.out.empty()) generator.out += '\n';
    return std::move(generator.out);
}

} // namespace atto2
