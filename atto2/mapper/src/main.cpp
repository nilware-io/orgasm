#include "count.h"
#include "gen.h"
#include "kernel.h"
#include "tokens.h"
#ifdef ATTO_WITH_CLANG
#include "clang_outline.h"
#include "import.h"
#endif
#include <algorithm>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>

using namespace atto2;

namespace {

const char* USAGE =
    "atto-kernel import <file.cpp>     [options] [-- clang flags]   C++ to kernel; writes nothing if a law fails\n"
    "atto-kernel check-laws <file.cpp> [options] [-- clang flags]   laws L1 and L2 and the opaque share of one file\n"
    "atto-kernel gen <file.kernel>     [options]                    kernel to C++\n"
    "atto-kernel fmt <file.kernel>     [options]                    kernel in its canonical form\n"
    "atto-kernel check <file.kernel>   [options] [-- clang flags]   the line rules, then whether C++ reads the same lines\n"
    "\n"
    "  -o FILE       write to FILE instead of standard output (fmt: may be the input)\n"
    "  --unit PATH   the path written in the file head (import, check-laws)\n"
    "  --cpp FILE    check: read the generated C++ as if it stood at FILE, for its includes\n"
    "  --gen FILE    check-laws: also write the generated C++ to FILE\n"
    "  --atto FILE   check-laws: also write the kernel to FILE\n"
    "  --lines-only  check: do not ask Clang\n"
    "  --fix         check: print the kernel as C++ reads it\n"
    "  --json        check-laws: one JSON object\n"
    "\n"
    "Exit code: 0 good, 1 a law or rule is broken, 2 Clang refuses the C++, 3 the importer failed, 4 wrong usage.\n";

struct Options {
    std::string command;
    std::string input;
    std::string output;
    std::string unit_path;
    std::string cpp_path;
    std::string gen_path;
    std::string atto_path;
    bool lines_only = false;
    bool fix = false;
    bool json = false;
    std::vector<std::string> flags;
};

struct UsageError : std::runtime_error {
    using std::runtime_error::runtime_error;
};

Options parse_options(int argc, char** argv) {
    Options options;
    std::vector<std::string> words(argv + 1, argv + argc);
    for (size_t i = 0; i < words.size(); i++) {
        auto value = [&]() -> std::string {
            if (i + 1 >= words.size()) throw UsageError(words[i] + " needs a value");
            return words[++i];
        };
        const std::string& word = words[i];
        if (word == "--") { options.flags.assign(words.begin() + long(i) + 1, words.end()); break; }
        if (word == "-o") options.output = value();
        else if (word == "--unit") options.unit_path = value();
        else if (word == "--cpp") options.cpp_path = value();
        else if (word == "--gen") options.gen_path = value();
        else if (word == "--atto") options.atto_path = value();
        else if (word == "--lines-only") options.lines_only = true;
        else if (word == "--fix") options.fix = true;
        else if (word == "--json") options.json = true;
        else if (word.starts_with("-")) throw UsageError("unknown option " + word);
        else if (options.command.empty()) options.command = word;
        else if (options.input.empty()) options.input = word;
        else throw UsageError("one file at a time: " + word);
    }
    if (options.input.empty()) throw UsageError("a command and a file are needed");
    return options;
}

std::string read_file(const std::string& path) {
    std::ifstream in(path, std::ios::binary);
    if (!in) throw UsageError("cannot read " + path);
    return {std::istreambuf_iterator<char>(in), {}};
}

void write_file(const std::string& path, const std::string& text) {
    if (path.empty()) {
        std::cout << text;
        return;
    }
    std::ofstream out(path, std::ios::binary);
    out << text;
    if (!out.flush()) throw UsageError("cannot write " + path);
}

int report_errors(const std::string& file, const std::vector<KernelError>& errors) {
    for (const KernelError& error : errors) std::cerr << file << ": " << error.what() << "\n";
    return errors.empty() ? 0 : 1;
}

#ifdef ATTO_WITH_CLANG

std::string json_string(const std::string& text) {
    std::string out = "\"";
    for (unsigned char c : text) {
        if (c == '"' || c == '\\') { out += '\\'; out += char(c); }
        else if (c < 0x20 || c >= 0x7f) {
            char code[8];
            snprintf(code, sizeof code, "\\u%04x", c);
            out += code;
        } else {
            out += char(c);
        }
    }
    return out + "\"";
}

std::string json_counts(const std::map<std::string, size_t>& counts) {
    std::string out = "{";
    for (auto& [name, n] : counts) out += (out.size() > 1 ? "," : "") + json_string(name) + ":" + std::to_string(n);
    return out + "}";
}

const char* verdict_name(Verdict verdict) {
    switch (verdict) {
    case Verdict::Held: return "held";
    case Verdict::Refused: return "refused by Clang";
    case Verdict::Failed: return "importer failed";
    case Verdict::L1Broken: return "L1 broken";
    case Verdict::L2Broken: return "L2 broken";
    }
    return "";
}

int exit_code(Verdict verdict) {
    if (verdict == Verdict::Held) return 0;
    if (verdict == Verdict::Refused) return 2;
    return verdict == Verdict::Failed ? 3 : 1;
}

void print_report(const std::string& file, const LawReport& r, bool json) {
    const Counts& c = r.counts;
    if (json) {
        std::cout << "{\"file\":" << json_string(file) << ",\"verdict\":" << json_string(verdict_name(r.verdict))
                  << ",\"message\":" << json_string(r.message) << ",\"tokens\":" << r.tokens
                  << ",\"comments\":" << r.comments << ",\"lexers_agree\":" << (r.lexers_agree ? "true" : "false")
                  << ",\"comments_in_order\":" << (r.comments_in_order ? "true" : "false") << ",\"raw\":" << c.raw << ",\"hidden\":" << c.hidden
                  << ",\"short_lambda\":" << c.short_lambda << ",\"macro\":" << c.macro << ",\"inactive\":" << c.inactive << ",\"define\":" << c.define
                  << ",\"lines\":" << r.unit.lines.size() << ",\"parse_s\":" << r.parse_seconds
                  << ",\"import_s\":" << r.import_seconds << ",\"generate_s\":" << r.generate_seconds
                  << ",\"total_s\":" << r.total_seconds << ",\"causes\":" << json_counts(c.causes)
                  << ",\"kinds\":" << json_counts(c.kinds) << "}\n";
        return;
    }
    std::cout << file << ": " << verdict_name(r.verdict);
    if (!r.message.empty()) std::cout << ": " << r.message;
    std::cout << "\n";
    if (r.verdict == Verdict::Refused || r.verdict == Verdict::Failed) return;
    double share = r.tokens ? 100.0 * double(c.raw + c.hidden) / double(r.tokens) : 0;
    std::cout << "  tokens " << r.tokens << ", comments " << r.comments << ", opaque " << c.raw + c.hidden << " (" << share
              << "%), short lambdas " << c.short_lambda << ", macro arguments " << c.macro << ", inactive " << c.inactive << ", #define " << c.define
              << ", " << r.total_seconds << " s\n";
    if (!r.lexers_agree) std::cout << "  our lexer and Clang's differ on this file\n";
    for (auto& [cause, n] : c.causes) std::cout << "  " << n << " " << cause << "\n";
}

int run_import(const Options& options, bool laws_only) {
    std::string path = std::filesystem::absolute(options.input).lexically_normal().string();
    std::string unit_path = options.unit_path.empty() ? options.input : options.unit_path;
    LawReport report = check_laws({path, unit_path, options.flags}, normalise(read_file(options.input)));
    if (laws_only) {
        if (!options.gen_path.empty()) write_file(options.gen_path, report.cpp);
        if (!options.atto_path.empty()) write_file(options.atto_path, print_unit(report.unit));
        print_report(options.input, report, options.json);
    } else if (report.verdict == Verdict::Held) {
        write_file(options.output, print_unit(report.unit));
    } else {
        std::cerr << options.input << ": " << verdict_name(report.verdict) << ": " << report.message << "\n";
    }
    return exit_code(report.verdict);
}

std::string show_line(const Line& line) {
    std::string text(info(line.kind).name);
    if (line.flag) text += line.flag;
    if (!line.text.empty()) text += " " + line.text;
    std::replace(text.begin(), text.end(), '\n', ' ');
    std::replace(text.begin(), text.end(), EXACT, ' ');
    return "'" + text + "'";
}

// `imp(gen(k)) = k`. Returns 1 and says where C++ reads something else.
int compare_with_cpp(const Options& options, const Unit& unit) {
    std::string cpp = generate(unit);
    std::string path = options.cpp_path.empty() ? options.input + ".cpp" : options.cpp_path;
    path = std::filesystem::absolute(path).lexically_normal().string();
    Unit read = import_source({path, unit.path, options.flags}, cpp);
    if (options.fix) write_file(options.output, print_unit(read));
    for (size_t i = 0; i < std::max(unit.lines.size(), read.lines.size()); i++) {
        if (i >= read.lines.size()) {
            std::cerr << "line " << unit.lines[i].number << ": written " << show_line(unit.lines[i]) << ", C++ reads nothing\n";
            return 1;
        }
        if (i >= unit.lines.size()) {
            std::cerr << "after the last line: C++ reads " << show_line(read.lines[i]) << "\n";
            return 1;
        }
        if (unit.lines[i].same(read.lines[i])) continue;
        std::cerr << "line " << unit.lines[i].number << ": written " << show_line(unit.lines[i]) << " at depth "
                  << unit.lines[i].depth << ", C++ reads " << show_line(read.lines[i]) << " at depth "
                  << read.lines[i].depth << "\n";
        return 1;
    }
    return 0;
}

#endif

int run(const Options& options) {
    if (options.command == "gen" || options.command == "fmt" || options.command == "check") {
        Unit unit = parse_unit(read_file(options.input));
        if (options.command == "fmt") {
            write_file(options.output, print_unit(unit));
            return 0;
        }
        if (int code = report_errors(options.input, check_lines(unit))) return code;
        if (options.command == "gen") {
            write_file(options.output, generate(unit));
            return 0;
        }
        if (options.lines_only) return 0;
#ifdef ATTO_WITH_CLANG
        return compare_with_cpp(options, unit);
#endif
    }
#ifdef ATTO_WITH_CLANG
    if (options.command == "import") return run_import(options, false);
    if (options.command == "check-laws") return run_import(options, true);
#else
    if (options.command == "import" || options.command == "check-laws" || options.command == "check") {
        throw UsageError("this build has no Clang; configure with -DATTO_LLVM=<folder>");
    }
#endif
    throw UsageError("unknown command " + options.command);
}

} // namespace

int main(int argc, char** argv) {
    try {
        return run(parse_options(argc, argv));
    } catch (const UsageError& error) {
        std::cerr << "atto-kernel: " << error.what() << "\n\n" << USAGE;
        return 4;
    } catch (const KernelError& error) {
        std::cerr << "atto-kernel: " << error.what() << "\n";
        return 1;
#ifdef ATTO_WITH_CLANG
    } catch (const ClangError& error) {
        std::cerr << "atto-kernel: refused by Clang: " << error.what() << "\n";
        return 2;
#endif
    } catch (const std::exception& error) {
        std::cerr << "atto-kernel: " << error.what() << "\n";
        return 3;
    }
}
