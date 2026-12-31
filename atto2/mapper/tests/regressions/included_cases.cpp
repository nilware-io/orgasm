int f(int x) {
  switch (x) {
    case 1: x++; break;
#define OP(n) case n: x -= n; break;
#include "ops.inc"
#undef OP
    default: break;
  }
  return x;
}
enum ops {
  first,
#define OP(n) op_##n,
#undef OP
  last
};
