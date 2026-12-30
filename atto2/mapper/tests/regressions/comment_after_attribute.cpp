// A comment behind an attribute that Clang does not know.
void g(int);
void f(int x) {
  do [[unknown::a]] /*C*/ { x--; } while (x);
  do [[unknown::a]] // C
  { x--; } while (x);
  do [[unknown::a]] /*C*/ x--; while (x);
  do [[unknown::a]] /*C*/ [[unknown::b]] /*D*/ { x--; } while (x);
  if (x) [[unknown::a]] /*C*/ { x--; }
  if (x) g(1); else [[unknown::a]] /*C*/ { x--; }
  while (x) [[unknown::a]] /*C*/ { x--; }
  [[unknown::a]] /*C*/ x = 1;
  [[unknown::a]] /*C*/ { x--; }
  [/*C*/[unknown::a]] { x--; }
  if (x) [ // C
    [unknown::a]] { x--; }
  [[unknown::a]]

  // C
  g(x);
}
