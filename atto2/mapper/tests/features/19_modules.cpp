module;
#define GMF 1
export module shapes;
export namespace shapes { struct Sq { int s; }; constexpr int area(Sq q) { return q.s * q.s; } }
int hidden() { return GMF; }
export { int vis() { return hidden(); } }
module :private;
int priv() { return 1; }
