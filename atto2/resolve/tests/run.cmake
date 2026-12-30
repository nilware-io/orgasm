# cmake -DTOOL=.. -DFILE=.. -DEXPECTED=.. [-DUPDATE=1] -P run.cmake
execute_process(COMMAND ${TOOL} marked --rules design,tuned --shuffles ${SHUFFLES} ${FILE} -- -std=c++20 ${FILE}
                OUTPUT_VARIABLE got RESULT_VARIABLE code)
if(NOT code EQUAL 0)
    message(FATAL_ERROR "exit ${code}")
endif()
if(UPDATE)
    file(WRITE ${EXPECTED} "${got}")
endif()
file(READ ${EXPECTED} want)
if(NOT got STREQUAL want)
    file(WRITE ${CMAKE_CURRENT_BINARY_DIR}/got.txt "${got}")
    message(FATAL_ERROR "answers differ from ${EXPECTED}; got.txt has the new ones")
endif()
