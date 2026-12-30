#include <vector>  /* v */
#include <map> // m
#  include  "e2.h"
#if 1 /* cond */ // why
int on;
#else // not
int off = 'x; don't /* stays
   here */
#  if A
  nested
#  endif
#endif // end
#if defined(ZZ) || \
    defined(YY)

  first

  second
#elif 1
int elif_on;
#endif
template <class T> T id(T t) { return t; } template int id<int>(int); template struct std::vector<int>; int after;
#define API __attribute__((visibility("default")))
#define NS_B namespace lib { inline namespace v2 {
#define NS_E } }
API int api(); API void body() { }
NS_B
int inside(); // c
NS_E
#define CHECK(x) if (!(x)) throw 1
#define FOREVER for (;;)
#define FN(n) void n()
#define DECL(x) int x
#define RET return 3
void u(int v) { CHECK(v); FOREVER { if (v) CHECK(v > 1); break; } FOREVER v++; DECL(k) = 2; DECL(kk); id([&]{ v = 1; v = 2; }); }
FN(named) { u(1); } int r() { RET; }
int multi(int a
#ifdef Q
 , int b
#endif
 ) { return a; }
int tern = 1 ? 2 : 3; int arr[] = { 1, 2,
#ifdef Q
  3,
#endif
}; ;
void st() { int z = ({ int q = 1; q; }); (void)z; asm("nop"); if constexpr (true) {} else {} if consteval { z = 1; } else { z = 2; } if (constexpr int c = 3; c > 2) {} }
class V { public: V(); private: int p; protected: virtual void f() = 0; void n() const noexcept; int d = [] { int i = 0; return i; }(); };
V::V() : p{1} { if (p) { } // x
  // y
}
