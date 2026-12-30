template <class A, class B> concept Same = __is_same(A, B);
template <class T> concept Addable = requires(T a, T b) { a + b; { a + b } -> Same<T>; };
template <class T> concept HasVal = requires { typename T::value_type; requires sizeof(T) > 1; { T::make() } noexcept; };
template <class T> concept Num = Addable<T> && !HasVal<T>;
template <Num T> T add(T a, T b) { return a + b; }
template <class T> requires Num<T> || HasVal<T> T add2(T a) { return a; }
template <class T> T add3(T a) requires Num<T> { return a; }
Num auto add4(Num auto a) { return a; }
static_assert(Num<int> && !Num<int*>);
int k = add(1, 2) + add4(3);
