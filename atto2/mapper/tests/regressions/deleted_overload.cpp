#include <type_traits>
void usef(float); void usei(int); void usei(float) = delete;
template <class T> T solved(void (*)(T)) { return T(0); }
int main() { static_assert(std::is_same_v<decltype(solved(usef)), float>); }
