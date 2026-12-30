export module shapes;

export import :part;

export namespace shapes {
  struct square { int side; int area() const { return side * side; } };
  template <shape T> int twice(const T& t) { return 2 * t.area(); }
}
export { int plain(int); enum class unit { mm, cm, }; }
export int inline_export() { return inside_module; }
export extern "C" int c_name(int);
export using length = int;

module :private; // the rest is not visible

int hidden() { return 1; }
