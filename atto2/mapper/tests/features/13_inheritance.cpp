struct Base { int b = 1; virtual ~Base() = default; virtual int f() const = 0; };
struct L : virtual Base { int f() const override { return 1; } };
struct R : public virtual Base { };
struct D final : L, protected R { using Base::b; D() : Base(), L(), R() {} int f() const final { return L::f(); } };
struct Del : Base { using Base::Base; explicit Del(int v) : Del() { b = v; } Del() {} int f() const override { return b; } };
int g(Base* p) { return dynamic_cast<D*>(p) ? static_cast<const Base*>(p)->f() : 0; }
