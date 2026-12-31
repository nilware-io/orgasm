#pragma once
#include "kernel.h"

namespace atto2 {

// The C++ of a unit, by kernel.md, section 12.1. The unit must pass check_lines().
// Throws KernelError for a '$' of the surface, which has no C++.
std::string generate(const Unit& unit);

} // namespace atto2
