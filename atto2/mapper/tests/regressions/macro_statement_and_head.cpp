bool check(bool);
#define CHECKED_IF(x) check(x); if (x)
#define CHECKED_ELSE(x) check(x); if (x) {} else
#define TRY_IT if (true)
#define OR_ELSE else
bool f(bool a) {
  CHECKED_IF(a) { return true; }
  CHECKED_ELSE(a) return false;

  CHECKED_IF(a) { check(a); } else { check(!a); }
  TRY_IT { check(a); } OR_ELSE { check(!a); }
  char selector = 0b1000'0000;  // NOLINT
  return selector;
}
int comments_around_else(int x) {
  if (x) x++; // same line
  // before
  else if (x > 1 // inside
           ) x--;
  // last
  return x;
}
