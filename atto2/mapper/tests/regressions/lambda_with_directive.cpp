int g(int);
auto opened = [](int x) {
#ifdef NEVER
  g(1);
#else
  g(2);
#endif
  return x;
};
auto kept_short = [](int x) {
#ifdef NEVER
  g(1);
#endif
  return x;
};
#define GUARD(x) if (!(x)) throw 1
void f(int a) { if (a) GUARD(a); else g(3); if (a) { GUARD(a); } else g(4); }
