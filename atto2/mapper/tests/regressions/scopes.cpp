#ifdef __cplusplus
extern "C" {
#endif
int c_function(void);
#ifdef __cplusplus
}
#endif
extern "C" struct c_struct { int a; } c_value; extern "C++" { template <class T> T id(T t) { return t; } }
#define OPEN_NS namespace lib { namespace detail {
#define CLOSE_NS } }
OPEN_NS

int hidden;

CLOSE_NS // lib
inline namespace [[deprecated]] w1 { namespace { int inside; } }
namespace alias = lib::detail; using lib::detail::hidden;
int asm_name() __asm__("other_name"); asm(".globl x");
class access_test { int a; public: protected : int b; private: ; friend class other; friend int fr(int a = 1) { return a; } };
int main() { try { throw 1; } /* a */ catch (int) /* b */ { } // c
  catch (...) { throw; }
  goto end; { end: ; } }
