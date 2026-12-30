template <typename T, int N = 4> struct Buf { T data[N]; static constexpr int size = N; };
template <class T> T twice(T v) { return v + v; }
template <template <class> class C, class T> struct Wrap { C<T> inner; };
template <class T> struct Box { T v; Box(T x) : v(x) {} };
template <class T> Box(T*) -> Box<T>;
template <class T> using Ptr = T*;
template <class T> constexpr T zero = T(0);
template <class T> struct Dep { using type = typename T::value_type; void f(T t) { t.template g<int>(); } };
extern template int twice<int>(int);
template int twice<int>(int);
int use() { Buf<int> b{}; Ptr<int> p = b.data; return twice(b.size) + zero<int> + Box{3}.v + *p; }
