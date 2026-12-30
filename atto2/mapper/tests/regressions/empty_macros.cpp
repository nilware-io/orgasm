#define NOTHING(x)
#define ANNOTATE
#define DECLARE(n) int n
#define BOTH(a, b) int a; int b
#define VALUES(X) X(p) X(q)
#define ONE(n) n,
NOTHING(1);
NOTHING(2) int a;
ANNOTATE int b;
DECLARE(c);
BOTH(d, e);
struct s {
  void f() {};
  int x;;
  NOTHING(3);
  NOTHING(4)
  ANNOTATE void g();
  NOTHING(5)
};
enum class en { VALUES(ONE) z };
enum class en2 { y, VALUES(ONE) };
void f(int x) {
  NOTHING(6);
  NOTHING(7) x++;
  if (x) NOTHING(8);
  if (x) NOTHING(9) x++; else NOTHING(10);
  DECLARE(q) = 1;
  DECLARE(r);
  ;;
  NOTHING(11)
}
namespace n { };
