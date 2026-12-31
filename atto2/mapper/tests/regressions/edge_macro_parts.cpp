#define WRAP(...) __VA_ARGS__
int k(int);
int q = WRAP([] { int i = 1; return i; }());
void f(int x) {
  WRAP(if (x) { k(1); k(2); })
  k(1) /* a */ ; /* b */ k(2);
  if (x) k(1); // c
  // d
  else k(2);
  x ? k(1)
    : k(2);
}
#define OPEN {
#define SHUT }
void m() OPEN k(1); SHUT
void n(int x) { if (x) OPEN k(1); SHUT }
