cmake_minimum_required(VERSION 3.25)
project(atto2_resolve LANGUAGES CXX)

# Needs an unpacked LLVM release with Clang's C++ libraries: -DLLVM_ROOT=...
set(LLVM_ROOT "" CACHE PATH "LLVM release tree (tested with 23.1.8)")
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release)
endif()
file(GLOB CLANG_RESOURCES "${LLVM_ROOT}/lib/clang/*")

add_executable(resolve src/main.cpp src/engine.cpp src/erase.cpp src/marks.cpp src/solver.cpp src/typefn.cpp)
target_include_directories(resolve SYSTEM PRIVATE "${LLVM_ROOT}/include")
target_compile_definitions(resolve PRIVATE RES="${CLANG_RESOURCES}")
target_compile_options(resolve PRIVATE -fno-rtti)
target_link_directories(resolve PRIVATE "${LLVM_ROOT}/lib")
file(GLOB LLVM_SHARED "${LLVM_ROOT}/lib/libLLVM.so*" "${LLVM_ROOT}/lib/libLLVM-*.so")
target_link_libraries(resolve PRIVATE clang-cpp ${LLVM_SHARED} pthread)
set_target_properties(resolve PROPERTIES BUILD_RPATH "${LLVM_ROOT}/lib")

enable_testing()
foreach(name examples typefn rules)
    add_test(NAME ${name} COMMAND ${CMAKE_COMMAND} -DTOOL=$<TARGET_FILE:resolve> -DSHUFFLES=200 -DFILE=${CMAKE_CURRENT_SOURCE_DIR}/tests/${name}.cpp
             -DEXPECTED=${CMAKE_CURRENT_SOURCE_DIR}/tests/expected/${name}.txt -P ${CMAKE_CURRENT_SOURCE_DIR}/tests/run.cmake)
endforeach()
# Strict text (STRICT.md): the examples with every variant, the leak test, and text that two types fit
add_test(NAME strict COMMAND ${CMAKE_COMMAND} -DTOOL=$<TARGET_FILE:resolve> -DSHUFFLES=50 -DRULES=repaired,trusting,bare,target,source,linked,forgotten,nocheck
         -DFILE=${CMAKE_CURRENT_SOURCE_DIR}/tests/strict.cpp -DEXPECTED=${CMAKE_CURRENT_SOURCE_DIR}/tests/expected/strict.txt -P ${CMAKE_CURRENT_SOURCE_DIR}/tests/run.cmake)
add_test(NAME same_text COMMAND ${CMAKE_COMMAND} -DTOOL=$<TARGET_FILE:resolve> -DFILE=${CMAKE_CURRENT_SOURCE_DIR}/tests/same_text.cpp
         -P ${CMAKE_CURRENT_SOURCE_DIR}/tests/same_text.cmake)
add_test(NAME two_types COMMAND ${CMAKE_COMMAND} -DTOOL=$<TARGET_FILE:resolve> -DFILE=${CMAKE_CURRENT_SOURCE_DIR}/tests/two_types.cpp
         -P ${CMAKE_CURRENT_SOURCE_DIR}/tests/two_types.cmake)
add_test(NAME own_signature COMMAND ${CMAKE_COMMAND} -DTOOL=$<TARGET_FILE:resolve> -DFILE=${CMAKE_CURRENT_SOURCE_DIR}/tests/own_signature.cpp
         -P ${CMAKE_CURRENT_SOURCE_DIR}/tests/same_answers.cmake)
