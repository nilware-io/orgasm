#pragma once
// Runtime of generated atto code.
//
// Generated C++ never lets C++ choose a type. Whole numbers go through add, sub, mul, div and rem:
// both operands deduce one T, so operands of two types do not compile, and all of them wrap. to_int
// is the only way from a fraction to a whole number. An option compares with an option of the same
// type or with exactly what it holds.
//
// Fractions go through functions of the same names. The reason is g++ 15: inside one expression it
// takes a converted whole number for something that is never -0, also when it is negated. It then
// gives -0 for 0.0 - static_cast<double>(i) with i = 0, at every -O. A parameter hides that.
//
// Each step of a fraction must be rounded in its own type. The checks below refuse builds in which it
// is not. Clang takes the pragma; g++ has no such pragma and needs -ffp-contract=off on the command
// line.
//
// A program that divides by zero prints a message with its atto line and exits with status 3. With
// ATTO_TRAP_THROWS it throws atto::stopped instead, so that a test can run many programs.
//
// language.md 11.5 and 11.6.

#include <cfloat>
#include <charconv>
#include <concepts>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <type_traits>

#ifdef __clang__
#pragma STDC FP_CONTRACT OFF
#endif
#if FLT_EVAL_METHOD != 0
#error "atto needs fractions that are computed in their own type"
#endif
#ifdef __FAST_MATH__
#error "atto needs exact rules for fractions"
#endif

namespace atto {

template <class T> concept whole = std::integral<T> && !std::same_as<T, bool>;
template <class T> concept fraction = std::same_as<T, float> || std::same_as<T, double>;
static_assert(std::numeric_limits<float>::is_iec559 && std::numeric_limits<double>::is_iec559);

struct stopped { const char* place; };

[[noreturn]] inline void stop(const char* place) {
#ifdef ATTO_TRAP_THROWS
    throw stopped{place};
#else
    std::fflush(stdout);
    std::fprintf(stderr, "stopped: division by zero at %s\n", place);
    std::exit(3);
#endif
}

// Unsigned and at least 32 bits wide, so that neither promotion nor overflow can change a result.
template <whole T> using wide = std::conditional_t<(sizeof(T) < 4), std::uint32_t, std::make_unsigned_t<T>>;

template <whole T> constexpr T add(T a, T b) noexcept { return static_cast<T>(static_cast<wide<T>>(a) + static_cast<wide<T>>(b)); }
template <whole T> constexpr T sub(T a, T b) noexcept { return static_cast<T>(static_cast<wide<T>>(a) - static_cast<wide<T>>(b)); }
template <whole T> constexpr T mul(T a, T b) noexcept { return static_cast<T>(static_cast<wide<T>>(a) * static_cast<wide<T>>(b)); }
template <whole T> constexpr T neg(T a) noexcept { return sub(static_cast<T>(0), a); }

template <fraction T> constexpr T add(T a, T b) noexcept { return a + b; }
template <fraction T> constexpr T sub(T a, T b) noexcept { return a - b; }
template <fraction T> constexpr T mul(T a, T b) noexcept { return a * b; }
template <fraction T> constexpr T div(T a, T b) noexcept { return a / b; }
template <fraction T> constexpr T neg(T a) noexcept { return -a; }

template <whole T> constexpr T div(T a, T b, const char* place) {
    if (b == static_cast<T>(0)) stop(place);
    if constexpr (std::signed_integral<T>) {
        if (b == static_cast<T>(-1)) return neg(a);
    }
    return static_cast<T>(a / b);
}

template <whole T> constexpr T rem(T a, T b, const char* place) {
    if (b == static_cast<T>(0)) stop(place);
    if constexpr (std::signed_integral<T>) {
        if (b == static_cast<T>(-1)) return static_cast<T>(0);
    }
    return static_cast<T>(a % b);
}

// Towards zero, then the nearest end of the range; 0 for not-a-number.
template <whole T, fraction F> constexpr T to_int(F x) noexcept {
    constexpr F high = static_cast<F>(std::uint64_t{1} << (std::numeric_limits<T>::digits - 1)) * static_cast<F>(2);
    if (x != x) return static_cast<T>(0);
    if (x >= high) return std::numeric_limits<T>::max();
    if constexpr (std::unsigned_integral<T>) {
        if (x <= static_cast<F>(-1)) return static_cast<T>(0);
    } else {
        if (x < -high) return std::numeric_limits<T>::min();
    }
    return static_cast<T>(x);
}

// Does nothing, and is an effect. Without one, C++ may take a loop or a function that calls itself for
// something that ends, and go on behind it.
inline volatile char here = 0;
inline void turn() noexcept { static_cast<void>(here); }

template <class T> struct option {
    bool has;
    T value;
};

template <class T> constexpr option<T> some(T x) noexcept { return option<T>{true, x}; }
template <class T> constexpr option<T> none() noexcept { return option<T>{false, T{}}; }
template <class T> constexpr bool equal(option<T> a, option<T> b) noexcept { return a.has == b.has && (!a.has || a.value == b.value); }
template <class T> constexpr bool equal(option<T> a, T b) noexcept { return a.has && a.value == b; }
template <class T> constexpr bool equal(T a, option<T> b) noexcept { return b.has && a == b.value; }

// Only for a check build: does not compile if C++ gives the expression another type than T.
template <class T, class U> requires std::same_as<std::remove_cvref_t<U>, T> constexpr T is(U&& x) noexcept { return static_cast<U&&>(x); }

inline void print(bool x) { std::puts(x ? "true" : "false"); }

template <whole T> void print(T x) {
    if constexpr (std::signed_integral<T>) std::printf("%lld\n", static_cast<long long>(x));
    else std::printf("%llu\n", static_cast<unsigned long long>(x));
}

// The fewest digits that read back as the same value, laid out as in the interpreter.
template <fraction T> void print(T x) {
    if (x != x) {
        std::puts("nan");
        return;
    }
    char text[64];
    const char* end = std::to_chars(text, text + sizeof text, x, std::chars_format::scientific).ptr;
    const char* at = text;
    if (*at == '-') {
        std::putchar('-');
        ++at;
    }
    if (*at == 'i' || x == static_cast<T>(0)) {
        std::puts(*at == 'i' ? "inf" : "0");
        return;
    }
    char digits[32];
    int count = 0, power = 0;
    for (; *at != 'e'; ++at) {
        if (*at != '.') digits[count++] = *at;
    }
    const bool less = at[1] == '-';
    for (at += 2; at != end; ++at) power = power * 10 + (*at - '0');
    if (less) power = -power;
    if (power >= 0 && power < 21) {
        for (int i = 0; i < count || i <= power; ++i) {
            if (i == power + 1) std::putchar('.');
            std::putchar(i < count ? digits[i] : '0');
        }
        std::putchar('\n');
    } else if (power < 0 && power >= -6) {
        std::printf("0.%.*s%.*s\n", -power - 1, "000000", count, digits);
    } else {
        std::printf("%c%s%.*se%+d\n", digits[0], count > 1 ? "." : "", count - 1, digits + 1, power);
    }
}

}  // namespace atto
