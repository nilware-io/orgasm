#define IGN(x) _Pragma("clang diagnostic push") _Pragma(x)
#define POP _Pragma("clang diagnostic pop")
IGN("clang diagnostic ignored \"-Wall\"") // why
#if 1
int a;
#endif
POP
void f(int x) { IGN("clang diagnostic ignored \"-Wall\"") f(1); POP if (x) POP f(2); IGN("clang diagnostic ignored \"-Wall\""); }
struct S { POP int q; };
IGN("clang diagnostic ignored \"-Wall\"")
