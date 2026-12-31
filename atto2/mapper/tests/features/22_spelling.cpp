#include <cstdint>
#include <vector>
int hex = 0xFF; int bin = 0b1010; int sep = 1'000'000; float fl = 1.50f; char ch = '\x41';
const char* raw = R"(a\b)"; const char* cat = "ab" "cd";
std::uint32_t u = 1u; std::vector<int> v{1, 2};
auto au = 3; decltype(au) da = 1;
int const ec = 1; unsigned int ui = 1;
int (paren) = ((2)); auto tr() -> int { return 1; }
typedef int I1; using I2 = int;
int sz = sizeof(int) + sizeof hex; bool al = true and false;
void two(int, int unused); int m1 = 1, m2 = 2;
int cst = (int)2.5 + int(2.5) + static_cast<int>(2.5);
