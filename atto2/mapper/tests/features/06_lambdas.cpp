int f(int a, int b) {
  auto l0 = [] { return 1; };
  auto l1 = [&a, b]() mutable -> int { a = ++b; return a; };
  auto l2 = [=, &a](auto x) { return x + b + a; };
  auto l3 = [p = a + 1, &q = b] { return p + q; };
  auto l4 = []<class T, int N>(T (&)[N]) noexcept { return N; };
  auto l5 = [](auto... xs) constexpr { return (xs + ... + 0); };
  auto l6 = []<class T>(T t) requires(sizeof(T) > 1) { return t; };
  int arr[3]{};
  return l0() + l1() + l2(1) + l3() + l4(arr) + l5(1, 2) + l6(3);
}
struct S { int m; auto g() { return [this] { return m; }; } auto h() { return [*this] { return m; }; } };
