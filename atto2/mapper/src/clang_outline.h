#pragma once
#include "items.h"

namespace atto2 {

struct ClangError : std::runtime_error {
    using std::runtime_error::runtime_error;
};

// Parses `source` as if it were the content of `path`. Throws ClangError if Clang reports an error.
Outline outline_with_clang(const std::string& path, const std::string& source, const std::vector<std::string>& flags);

// Tokens and comments as Clang's raw lexer sees them, for law L1. Splices are removed, white space is not there.
struct RawTokens {
    std::vector<std::string> tokens;
    std::vector<std::string> comments;
};
RawTokens lex_with_clang(const std::string& source);

} // namespace atto2
