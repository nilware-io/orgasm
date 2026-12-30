module; // global fragment
#include <cstddef>
#define LIMIT 4
export module shapes:part; /* a partition */

export template <class T> concept shape = requires(T t) { t.area(); };
export constexpr std::size_t limit = LIMIT;
int inside_module = 2;
