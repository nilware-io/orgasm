namespace lib { struct T { int v; }; int area(T t) { return t.v; } inline namespace v2 { int deep(T) { return 2; } } }
int f(lib::T t) { return area(t) + lib::deep(t); }
int g(lib::T t) { using lib::area; return area(t); }
template <class X> int h(X x) { return area(x); }
int k = h(lib::T{1});
namespace al = lib;
int m(al::T t) { using namespace al; return al::area(t); }
