struct S { int a; int f(int x) const { return a + x; } int g(int) & { return 0; } int g(int) && { return 1; } };
int S::* pm = &S::a;
int (S::* pf)(int) const = &S::f;
int use(S s, S* q) { return s.*pm + (s.*pf)(1) + (q->*pf)(2); }
using Fn = int (*)(int, ...) noexcept;
