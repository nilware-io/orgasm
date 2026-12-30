#include <ranges>
#include <vector>
template <class V> int n(std::vector<int>& v) { int c = 0; for (int x : v | std::views::filter([](V i) { return i > 0; })) c += x; return c; }
int main() { std::vector<int> v{1, 2}; return n<int>(v) + n<float>(v) + n<double>(v) + n<short>(v) + n<const int&>(v) - 15; }
