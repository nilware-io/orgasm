#pragma once
#include "count.h"
#include "kernel.h"

namespace atto2 {

struct ImportOptions {
    std::string path;               // the C++ file
    std::string unit_path;          // as written in the kernel file
    std::vector<std::string> flags; // for Clang
};

enum class Verdict {
    Held,
    Refused, // Clang does not accept the file
    Failed,  // the importer could not write lines, or the lines break a rule of kernel.md
    L1Broken,
    L2Broken,
};

struct LawReport {
    Verdict verdict = Verdict::Held;
    std::string message;        // for every verdict but Held: what went wrong, or the first difference
    Unit unit;
    std::string cpp;            // generated from unit
    Counts counts;
    size_t tokens = 0;          // of the source, by Clang's raw lexer
    size_t comments = 0;
    bool comments_in_order = false; // a comment before else or catch moves behind the comments of its head
    bool lexers_agree = false;  // our tokens of the source are Clang's
    double parse_seconds = 0;   // Clang on the source
    double import_seconds = 0;  // tokens and tree to lines
    double generate_seconds = 0;
    double total_seconds = 0;
};

// Lines of `source` read as the content of options.path, without the laws. Throws ClangError or KernelError.
Unit import_source(const ImportOptions& options, const std::string& source);

// Imports `source`, generates C++, imports that, and compares: L1 on the tokens, L2 on the lines.
LawReport check_laws(const ImportOptions& options, const std::string& source);

} // namespace atto2
