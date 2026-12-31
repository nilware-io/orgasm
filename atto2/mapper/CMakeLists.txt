cmake_minimum_required(VERSION 3.20)
project(atto_mapper CXX)

set(ATTO_LLVM "" CACHE PATH "Unpacked LLVM release with Clang's headers and libclang-cpp. Empty: build without the importer.")

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release)
endif()

add_library(atto_kernel STATIC src/tokens.cpp src/kernel.cpp src/gen.cpp src/count.cpp src/build.cpp)
target_include_directories(atto_kernel PUBLIC src)
target_compile_options(atto_kernel PRIVATE -Wall -Wextra)

add_executable(atto src/main.cpp)
set_target_properties(atto PROPERTIES OUTPUT_NAME atto-kernel)
target_link_libraries(atto PRIVATE atto_kernel)
target_compile_options(atto PRIVATE -Wall -Wextra)

enable_testing()
find_package(Python3 COMPONENTS Interpreter REQUIRED)
add_executable(atto_unit_tests tests/unit_tests.cpp)
target_link_libraries(atto_unit_tests PRIVATE atto_kernel)
add_test(NAME unit COMMAND atto_unit_tests)

if(ATTO_LLVM)
    file(GLOB ATTO_RESOURCE_DIR "${ATTO_LLVM}/lib/clang/*")
    list(GET ATTO_RESOURCE_DIR 0 ATTO_RESOURCE_DIR)
    find_library(ATTO_CLANG_LIBRARY clang-cpp PATHS "${ATTO_LLVM}/lib" NO_DEFAULT_PATH REQUIRED)

    add_library(atto_import STATIC src/clang_outline.cpp src/import.cpp)
    target_include_directories(atto_import SYSTEM PRIVATE "${ATTO_LLVM}/include")
    target_link_libraries(atto_import PUBLIC atto_kernel PRIVATE "${ATTO_CLANG_LIBRARY}")
    # LLVM is built without type information.
    set_source_files_properties(src/clang_outline.cpp PROPERTIES
        COMPILE_OPTIONS "-fno-rtti"
        COMPILE_DEFINITIONS "ATTO_RESOURCE_DIR=\"${ATTO_RESOURCE_DIR}\"")
    target_compile_definitions(atto PRIVATE ATTO_WITH_CLANG)
    target_link_libraries(atto PRIVATE atto_import)

    foreach(suite features vectors regressions modules random damage comments)
        add_test(NAME ${suite} COMMAND Python3::Interpreter
            "${CMAKE_CURRENT_SOURCE_DIR}/tests/run.py" --atto $<TARGET_FILE:atto>
            --clang "${ATTO_LLVM}/bin/clang++" ${suite})
    endforeach()
endif()
