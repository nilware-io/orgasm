#include <concepts>
#include <cstdio>
#include <cstdint>
template <class T> concept picks_own = requires(T s, float r) { { s += r } -> std::same_as<T&>; };
static_assert(picks_own<float> && picks_own<double> && picks_own<long double> && picks_own<int> && picks_own<short> && picks_own<unsigned>);
template <class T> T total(const std::int16_t* p, int n) { T s = T(0); for (int i = 0; i < n; ++i) s += p[i]; return s; }
int main() { std::int16_t pcm[3] = {30000, 30000, 30000}; std::printf("asked type int16_t: %d   int: %d\n", total<std::int16_t>(pcm, 3), total<int>(pcm, 3)); }
