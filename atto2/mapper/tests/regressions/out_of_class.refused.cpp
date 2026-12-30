class rack { float s = 0; public: float tick(); };
template <class H0> float rack::tick__probe() { H0 x = s; return x; }
float rack::tick() { return s; }
int main() { rack r; return r.tick() != 0; }
