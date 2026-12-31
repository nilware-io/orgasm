#define WARN_PUSH(x)
#define WARN_POP()
#define MATCHER(n) \
  struct n##_t { bool match(int a) const; }; \
  inline n##_t n() { return {}; } \
  inline bool n##_t::match(int a) const
int g(int);
WARN_PUSH(4251 \
/* class needs a comment */)

#ifdef NEVER
#endif
namespace a {
  struct s { int x; };
} WARN_POP() // 4251

#ifndef NEVER
#define NEVER
#endif
namespace b { int y; }
WARN_PUSH(1) WARN_POP() /* both */
#undef NEVER
int z;
MATCHER(is_empty) { if (a) { return true; } return g(a); }
int f(int x) {
  WARN_PUSH(1)
  if (x) { WARN_POP() g(1); }
  WARN_PUSH(2) return x;
}
int h(int x) { if (x) WARN_POP() return 1; while (x) WARN_POP() x--; return 0; }
