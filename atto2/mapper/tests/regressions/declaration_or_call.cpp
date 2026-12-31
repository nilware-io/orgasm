struct T { T() {} T(int) {} };
void f(int y) { T(x); int b = 2; b * b; }
template <int b> void g() { b * b; }
