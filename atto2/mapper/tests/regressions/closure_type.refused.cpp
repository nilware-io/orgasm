#include <ranges>
#include <vector>
#include <cstdio>
#include <typeinfo>
int main() { std::vector<int> v{1,2,3};
  auto r = v | std::views::filter([](int i) { return i & 1; });
  int s = 0; for (int x : r) s += x;
  decltype(r) q = v | std::views::filter([](int i) { return i & 1; });  // same text, other closure type
}
