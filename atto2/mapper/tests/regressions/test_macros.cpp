struct message { template <class T> message& operator<<(const T&) { return *this; } };
struct done { void operator=(const message&) const {} };
struct test { virtual void body() = 0; };
#define TEST(suite, name) \
  static_assert(sizeof(#name) > 1, ""); \
  class suite##_##name : public test { void body() override; static int info_; }; \
  int suite##_##name::info_ = 0; \
  void suite##_##name::body()
#define EXPECT(x) switch (0) case 0: default: if (x) ; else done() = message()
#define SECTION(name) if (int s_ = 1)
#define EACH(d, c) if (bool once = true) for (auto& r_ = c; once; once = false) for (d : r_)
#define NAME(n) n
TEST(math, adds) {
  EXPECT(1 + 1 == 2);
  EXPECT(1 + 1 == 2) << "sum" << 2;
  if (1) EXPECT(true);
  SECTION("one") { EXPECT(true); }
  SECTION("two") EXPECT(true);
  int v[3] = {};
  EACH(int& i, v) { i = 1; }
  EACH(int& i, v) i = 2;
}
void NAME(plain)(int) { ; }
