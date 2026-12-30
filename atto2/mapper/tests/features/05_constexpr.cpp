constexpr int sq(int x) { return x * x; }
consteval int cube(int x) { return x * x * x; }
constinit int g = sq(3);
constexpr int arr[sq(2)] = {1, 2, 3, 4};
template <class T> constexpr int pick() { if constexpr (sizeof(T) > 2) { return 1; } else { return 0; } }
static_assert(cube(2) == 8, "cube");
enum E { A = sq(5), B };
int main() { constexpr int c = cube(3); return c + pick<char>() + g; }
