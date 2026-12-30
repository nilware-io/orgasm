struct Err { int code; };
struct Ctor { int v; Ctor(int x) try : v(x) { if (x) throw Err{x}; } catch (...) { } };
void safe() noexcept; void maybe() noexcept(sizeof(int) == 4); void may();
int f(int x) {
  try { if (x) throw Err{1}; safe(); }
  catch (const Err& e) { return e.code; }
  catch (int) { throw; }
  catch (...) { return noexcept(may()); }
  return 0;
}
