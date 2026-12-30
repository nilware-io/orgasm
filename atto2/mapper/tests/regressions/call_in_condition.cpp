#define VERSION(a, b) ((a) * 100 + (b))
#define EMPTY(x)
#if VERSION(1, 2) > 3

EMPTY(1)

#if VERSION(1, 2) > 4 && VERSION(1, 2) > 5
int a;
#endif
#endif
#if VERSION(1, 2) > 3
[[nodiscard]] int f() { return 1; }
#endif
