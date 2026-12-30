// The enum keyword stands in a macro, so the line does not show it.
#define MY_ENUM(N) enum class N
#define FLAGS(N, T) enum N : T
#define KIND(key, N) enum key N
#define ENUM enum
MY_ENUM(W) { a, b };
FLAGS(F, unsigned) { f1 = 1, f2 = 2, };
KIND(class, K) { k };
KIND(struct, L) { /* none */ };
ENUM Z { p, q /*C*/ };
struct S { MY_ENUM(inner) { x, y }; ENUM { u, v } m; };
