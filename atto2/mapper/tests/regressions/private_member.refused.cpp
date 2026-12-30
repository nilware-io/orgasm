namespace atto { template <class T> struct members; }
template <class T> class smoother { T k{}; T y{}; };
template <class T> struct atto::members<smoother<T>> { static void each(auto& o, auto f) { f("k", o.k); f("y", o.y); } };
int main() { smoother<float> s; atto::members<smoother<float>>::each(s, [](auto, auto&) {}); }
