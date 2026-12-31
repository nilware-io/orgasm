[[nodiscard("use it")]] int f();
[[deprecated]] void old();
[[noreturn]] void die();
struct E {}; struct H { [[no_unique_address]] E e; int x; };
int g([[maybe_unused]] int a) { if (a > 1) [[likely]] { return 1; } else [[unlikely]] { return 0; } }
[[gnu::always_inline]] inline int h() { return 1; }
[[vendor::unknown]] int z;
void lp(int n) { [[clang::loop_hint]] ; [[assume(n > 0)]]; }
