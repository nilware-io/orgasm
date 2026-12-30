// Lambdas with statements in kinds that do not open them: the body stays in the text and counts as hidden.
using T = decltype([](int a) { int b = a; return b; });
typedef decltype([](int a) { int b = a; return b; }) U;
template <class X> using V = decltype([](X a) { X b = a; return b; });
int f(int n) {
  using Local = decltype([](int a) { int b = a; return b; });
  void* where[] = {&&one, &&two};
  goto *[&] { int i = n > 0; return where[i]; }();
one:
  return Local{}(n);
two:
  return [](int a) { int b = a; return b; }(n);
}
enum E { e0 = [] { int k = 4; return k; }(), e1 };
int s(int x) {
  switch (x) { case [] { int k = 4; return k; }(): return 1; }
  return 0;
}
struct base {};
struct derived : decltype([] { int k = 4; k++; return base{}; }()) {};
