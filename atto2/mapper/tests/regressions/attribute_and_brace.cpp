void a(); 
void f(int x){ if (x) [[likely]] { a(); } }
void g(int x){ if (x) { [[likely]] a(); } }
