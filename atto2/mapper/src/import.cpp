#include "import.h"
#include "build.h"
#include "clang_outline.h"
#include "gen.h"
#include "tokens.h"
#include <algorithm>
#include <chrono>

namespace atto2 {

namespace {

struct Timer {
    std::chrono::steady_clock::time_point start = std::chrono::steady_clock::now();

    double take() {
        auto now = std::chrono::steady_clock::now();
        double seconds = std::chrono::duration<double>(now - start).count();
        start = now;
        return seconds;
    }
};

void refuse_broken_lines(const Unit& unit) {
    // Lines are numbered as they will stand in the file.
    Unit numbered = parse_unit(print_unit(unit));
    std::vector<KernelError> errors = check_lines(numbered);
    if (!errors.empty()) throw errors.front();
}

std::vector<std::string> own_tokens(const std::string& source) {
    std::vector<std::string> out;
    for (const Token& token : tokenize(source)) {
        if (token.kind != TokenKind::Comment) out.push_back(token_text(source, token));
    }
    return out;
}

std::string around(const std::vector<std::string>& words, size_t at) {
    std::string out;
    for (size_t i = at < 4 ? 0 : at - 4; i < std::min(words.size(), at + 5); i++) out += (out.empty() ? "" : " ") + words[i];
    return out;
}

std::string first_difference(const std::vector<std::string>& a, const std::vector<std::string>& b) {
    size_t i = 0;
    while (i < a.size() && i < b.size() && a[i] == b[i]) i++;
    if (i == a.size() && i == b.size()) return "";
    return "token " + std::to_string(i) + ": source [" + around(a, i) + "] generated [" + around(b, i) + "]";
}

std::string first_difference(const Unit& a, const Unit& b) {
    auto show = [](const Unit& u, size_t i) {
        if (i >= u.lines.size()) return std::string("nothing");
        const Line& line = u.lines[i];
        std::string text = std::to_string(line.depth) + " " + std::string(info(line.kind).name);
        if (line.flag) text += line.flag;
        return text + " " + line.text.substr(0, 80) + (line.blank ? " (after a blank line)" : "");
    };
    size_t i = 0;
    while (i < a.lines.size() && i < b.lines.size() && a.lines[i].same(b.lines[i])) i++;
    if (i == a.lines.size() && i == b.lines.size()) return "";
    return "line " + std::to_string(i) + ": [" + show(a, i) + "] became [" + show(b, i) + "]";
}

} // namespace

Unit import_source(const ImportOptions& options, const std::string& source) {
    Unit unit = build_unit(options.unit_path, source, outline_with_clang(options.path, source, options.flags));
    refuse_broken_lines(unit);
    return unit;
}

LawReport check_laws(const ImportOptions& options, const std::string& source) {
    LawReport report;
    Timer total;
    Timer timer;
    auto fail = [&](Verdict verdict, const std::string& message) {
        report.verdict = verdict;
        report.message = message;
        report.total_seconds = total.take();
        return report;
    };
    try {
        Outline outline = outline_with_clang(options.path, source, options.flags);
        report.parse_seconds = timer.take();
        report.unit = build_unit(options.unit_path, source, outline);
        refuse_broken_lines(report.unit);
        report.import_seconds = timer.take();
        report.cpp = generate(report.unit);
        report.generate_seconds = timer.take();
    } catch (const ClangError& error) {
        return fail(Verdict::Refused, error.what());
    } catch (const std::runtime_error& error) {
        return fail(Verdict::Failed, error.what());
    }
    report.counts = count_opaque(report.unit);
    RawTokens before = lex_with_clang(source);
    RawTokens after = lex_with_clang(report.cpp);
    report.tokens = before.tokens.size();
    report.comments = before.comments.size();
    report.lexers_agree = own_tokens(source) == before.tokens;
    report.comments_in_order = before.comments == after.comments;
    if (before.tokens != after.tokens) return fail(Verdict::L1Broken, first_difference(before.tokens, after.tokens));
    std::sort(before.comments.begin(), before.comments.end());
    std::sort(after.comments.begin(), after.comments.end());
    if (before.comments != after.comments) {
        return fail(Verdict::L1Broken, "comments: " + first_difference(before.comments, after.comments));
    }
    try {
        Unit again = import_source(options, report.cpp);
        std::string difference = first_difference(report.unit, again);
        if (!difference.empty()) return fail(Verdict::L2Broken, difference);
    } catch (const std::runtime_error& error) {
        return fail(Verdict::L2Broken, std::string("the generated C++ is refused: ") + error.what());
    }
    report.total_seconds = total.take();
    return report;
}

} // namespace atto2
