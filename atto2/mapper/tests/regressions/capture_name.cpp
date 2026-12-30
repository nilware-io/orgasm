#include <vector>
#include <cstdio>
// member list v; grab done($v) [&] body: do n += v.size()   -> pin named v hides the outer v
struct osc { float a; std::size_t size() const { return 1; } };
int main() { std::vector<osc> v{{1},{2},{3}}; std::size_t n = 0, m = 0;
  std::erase_if(v, [&](osc& v) { n += v.size(); return false; });
  std::erase_if(v, [&](osc& p) { m += v.size(); return false; });
  std::printf("pin named v: %zu   meant: %zu\n", n, m); }
