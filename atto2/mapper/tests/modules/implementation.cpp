module;
#include <cstddef>
module parts;
import :detail;
int parts_function(int x) { std::size_t n = detail_of(x); return int(n); }
