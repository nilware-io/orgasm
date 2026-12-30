#include <cstdio>
struct reg { reg(void (*)()) {} };
#define TEST(n) static void n(); static reg r_##n{n}; static void n()
#define FOREACH(d, c) for (d : c)
TEST(adds) {
  int a = 1;
  if (a + 1 != 2) std::puts("bad");
}
int s(int (&v)[3]) { int t = 0; FOREACH(int x, v) { t += x; } return t; }
