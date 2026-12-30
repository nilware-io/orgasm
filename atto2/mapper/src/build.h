#pragma once
#include "items.h"

namespace atto2 {

// Lines of a unit from the source text and the outline that Clang gave. `source` must be normalised.
Unit build_unit(const std::string& path, const std::string& source, const Outline& outline);

} // namespace atto2
