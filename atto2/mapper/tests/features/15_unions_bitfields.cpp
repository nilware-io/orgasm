union U { int i; float f; struct { short lo, hi; } s; };
struct Bits { unsigned a : 3; unsigned : 0; unsigned b : 5 = 2; union { int x; char y; }; };
enum class Color : unsigned char { Red, Green = 4 };
struct alignas(16) Al { char c; };
int f() { U u{.f = 1.0f}; Bits b{}; b.a = 5; b.x = 0x10; return u.i + b.a + b.y + static_cast<int>(Color::Green); }
