#if 0
int a'b; // not C++ at all
#elif 0
#  if 1
int nested;
#  else
int other;
#  endif
#elif defined(NEVER) /* why
not */
"unterminated
#else // the active one
int active;
#endif
#ifdef NEVER
#elif 1
int second;
#elifdef NEVER
int third;
#else

int fourth;

#endif
/* a comment
   before */ #ifdef NEVER
int hidden;
/* and
   here */ #endif
int g(int);
void f(int x) {
#if 1
  if (x) {
#else
  while (x) {
#endif
    g(1);
  }
  if (x)
#ifdef NEVER
    g(2);
#else
    g(3);
#endif
  if (x) { g(4); }
#ifdef NEVER
  else { g(5); }
#endif
}
%:define DIGRAPH 1
