struct { int a; } const table[] = { {1}, {2}, };
static struct point { int x, y; } origin = {0, 0}, *where /* c */ = &origin;
const enum { ON, OFF } mode = ON;
struct /* a */ commented /* b */ { /* c */ } /* d */ var1 /* e */ ; // f
struct empty { } // g
  var2;
[[nodiscard]] int f1(); __attribute__((unused)) static int f2() { return 1; }
struct [[deprecated]] old { [[no_unique_address]] int m; } __attribute__((packed));
int g(int x) noexcept(noexcept(f1()))
{
  if (x) [[unknown::one]] { g(1); } else [[unknown::two]] { g(2); }
  while (x) [[unknown::three]] g(3);
  do [[unknown::four]] { x--; } while (x);
  [[unknown::five]] x = 1;
  [[likely]] [[unknown::six]] x = 2;
  __extension__ ({ x = 3; });
  if (int y = x; y) { } else if (y > 1) { } else /* z */ if (y > 2) { } // w
  else if (y > 3) ;
  else { if (y > 4) { } }
  for (int i = 0; i < 3; i++) ;
  for (;;) { break; }
  switch (x) { case 1: { } case 2: default: { } }
  extern int elsewhere;
  using namespace std; struct inner { int k; void h() { k = 1; } } it;
  auto l = [x, y = [] { int q = 1; return q; }()](int z = [] { int w = 2; return w; }()) mutable -> int { x++; return x + y + z; };
  static_assert([] { int a = 1; return a; }() == 1);
  return x;
}
namespace std { }
template <class T, class U = int> requires (sizeof(T) > 0) struct tpl { template <class V> friend struct tpl2; T t; };
template <> struct tpl<int, int> { }; template <class T> struct tpl<T, char>; extern template struct tpl<char, int>; template struct tpl<long>;
template <class T> int vt = 1; template <> int vt<int> = 2; template int vt<char>; template <class T> int ft(T) { return 0; } template int ft(int); template <> int ft(char) { return 1; }
int (*fp)(int), (*fa[2])(int) = {}; int operator""_k(unsigned long long);
