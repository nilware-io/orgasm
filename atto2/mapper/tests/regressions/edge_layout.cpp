// first
/* block
     keeps   its bytes */ int before; // t1

#define LONG(a, b) \
    do { a; /* c */ \
         b; } while (0) // trailing
#define EMPTY
typedef struct { int a, *b; } pair_t, *pair_p;
typedef enum E0 { e0a, e0b = 3 } E0;
struct { int q; } anon /* mid */ ;
struct outer { struct { int in; } x, y; union { int u; float f; }; enum { K = 1, }; struct fwd *p; friend bool operator==(const outer&, const outer&) { return true; } int b1 : 3, : 2, b2 : 1; } ;
enum { A1, // one
  A2 /* two */ , A3 // three
};
#define XS X(p1) X(p2)
enum xs {
#define X(a) a,
  XS
#undef X
  X_last
};
enum ys { Y0
#ifdef NOPE
 , Y1
#endif
};
extern "C" int c1(int); extern "C" { int c2(int); }
namespace a::b { inline namespace v1 { int z; } } // namespace a::b
namespace { int hid; }
const char* s1 = R"x(
  raw @k3f9   
| pipe
#not a directive
)x", *s2 = "a" "b" /* in */ "c"; int $dollar = 1, f$x = $dollar;
int g(int); int g2(int, int);
int f(int x) // head
{ // brace
  int y = g(x) // why
    ;
  if (x > 0 // positive
     ) { return y; } // after

  // otherwise
  else /* k */ if (x) /*l*/ // m
    g(1);
  else { if (y) g(2); }
  if (x) if (y) g(1); else g(2);
  if (x) { if (y) g(1); } else g(2);
  do g(3); while (x-- > 0); // dw
  do { g(3); /*a*/ } /*b*/ while (/*c*/ x-- > 0 /*d*/) /*e*/ ;
  LONG(g(1), g(2));
  for (;;) break;
  for (int i = 0, *p = &x; i < 3; ++i) { continue; }
  while (int k = g(1)) { x = k; }
  switch (x) { case 1: case 2: { g(1); } [[fallthrough]]; case 3 ... 5: g(2); break; default: ; }
  switch (x) case 9: g(3);
  if (x) [[likely]] { g(1); } else [[unlikely]] g(2);
  if (x) lab: { g(1); }
  [[maybe_unused]] int un = 0; struct loc { int a; } l1{1}, *l2 = &l1; using I = int; typedef int J; static_assert(true); int fwd(int); struct later;
  goto lab; end: return /*rc*/ x /*rd*/ ; }
void nothing() { return /* only */ ; }
void lams() {
  auto a = [](int i) { int j = i; return j; }(3) + [] { return 1; }();
  if (auto q = [&] { for (;;) {} return 1; }(); q) { g(q); }
  auto n = [](auto f) { return f([] { g(1); g(2); return 3; }); };
  auto m = [] { /* empty */ }; auto o = [] { g(1); // tail
  };
  g2(1, // one
     2); // two
  do { a++; } while ([]{ g(1); return 0; }());
}
struct T3 { int x, w; T3() try : x(1), w([]{ int i = 1; return i; }()) { g(1); } catch (int) { g(2); } catch (...) { } ~T3() = default; explicit(true) operator int() const&; };
template <class T> requires requires(T a) { a + a;  } struct cs;
