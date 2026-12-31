#pragma once
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace atto2 {

enum class TokenKind : uint8_t {
    Identifier, Number, String, Character, Punctuation, Unknown, Comment,
    Directive,  // one preprocessor line, from its '#' to its last token
    Inactive,   // one skipped region, from its first to its last non-blank character
};

struct Token {
    TokenKind kind;
    size_t begin;
    size_t end;

    bool is_trivia() const { return kind == TokenKind::Comment || is_directive(); }
    bool is_directive() const { return kind == TokenKind::Directive || kind == TokenKind::Inactive; }
};

struct Span {
    size_t begin;
    size_t end;
};

// Spaces, line ends and splices from `at` on.
size_t skip_space(std::string_view text, size_t at);

// `at` must not be white space.
Token next_token(std::string_view text, size_t at);

// The end of the last token of the directive whose '#' stands at `hash`. A comment after it is left out.
size_t directive_end(std::string_view text, size_t hash);

// Tokens of a piece of C++ without directives.
std::vector<Token> tokenize(std::string_view text);

// Tokens of a whole file: directives and skipped regions are one token each.
std::vector<Token> tokenize_file(std::string_view text, const std::vector<Span>& inactive);

// The regions between directives. `skipped` runs from the directive that opens a region to the one that ends it, and
// may hold several branches; the result has one span for each of them.
std::vector<Span> inactive_regions(std::string_view text, const std::vector<Span>& skipped);

// The text of a token without splices.
std::string token_text(std::string_view text, const Token& token);

size_t count_tokens(std::string_view text);

} // namespace atto2
