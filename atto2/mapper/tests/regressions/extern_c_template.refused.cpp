extern "C" { template <class H0> int cb__probe(int n) { H0 x = n; return x; } int cb(int n) { return cb__probe<int>(n); } }
int main() { return cb(0); }
