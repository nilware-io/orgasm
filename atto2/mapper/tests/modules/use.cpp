import <cstddef>;
import shapes;

int main() {
  std::size_t n = limit;
  shapes::square s{int(n)};
  return shapes::twice(s) == 32 ? 0 : 1;
}
