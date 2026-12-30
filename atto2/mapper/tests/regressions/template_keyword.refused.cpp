// original:  let $_ e = pick();  do e.get<float>(0);
struct ent { template <class T> T get(int) { return T(1); } }; ent pick() { return {}; }
#ifdef REAL
float f() { ent e = pick(); return e.get<float>(0); }
#else
template <class H0> float f__probe() { H0 e = pick(); return e.get<float>(0); }
float f() { return f__probe<ent>(); }
#endif
int main() { return f() != 1; }
