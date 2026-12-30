#include <compare>
struct V { int a;
  V operator+(const V& o) const { return {a + o.a}; }
  V& operator+=(const V& o) { a += o.a; return *this; }
  V& operator++() { ++a; return *this; } V operator++(int) { return *this; }
  int operator[](int i) const { return a + i; } int operator()(int i, int j) const { return i * j; }
  explicit operator bool() const { return a; } V* operator->() { return this; }
  auto operator<=>(const V&) const = default;
};
constexpr long long operator""_km(unsigned long long v) { return v * 1000; }
int f(V p, V q) { V r = p + q; r += q; ++r; r++; if (r) return r[1] + r(2, 3) + r->a + (p < q) + (p != q) + int(3_km); return r.operator+(q).a; }
