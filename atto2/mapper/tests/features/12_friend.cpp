class B; template <class T> class Tm;
class A { int secret = 3; friend class B; friend int peek(const A& a) { return a.secret; } friend int peek2(const A&); template <class T> friend class Tm;
public: A() = default; A(const A&) = delete; protected: int prot = 1; };
int peek2(const A& a) { return a.secret; }
class B { public: int get(A& a) { return a.secret; } };
