# cmake -DTOOL=.. -DFILE=.. -P same_answers.cmake: the answers must not depend on -DOTHER, only whether they are right may.
# `also_param` is left out for strict text: there the marked text itself differs, `take_int($to(x))` against `take_int(x)`.
foreach(define NONE OTHER)
    execute_process(COMMAND ${TOOL} marked --rules design,tuned,repaired,bare --shuffles 20 ${FILE} -- -std=c++20 -D${define} ${FILE}
                    OUTPUT_VARIABLE got_${define} RESULT_VARIABLE code)
    if(NOT code EQUAL 0)
        message(FATAL_ERROR "exit ${code}")
    endif()
    string(REGEX REPLACE " \\[(not )?as written\\]" "" got_${define} "${got_${define}}")
    string(REGEX REPLACE "bare also_param[^\n]*\n" "" got_${define} "${got_${define}}")
endforeach()
foreach(rules design tuned repaired)
    if(NOT got_NONE MATCHES "${rules} also_param param x: solved int")
        message(FATAL_ERROR "a parameter that is used otherwise is not solved:\n${got_NONE}")
    endif()
endforeach()
if(NOT got_NONE STREQUAL got_OTHER)
    message(FATAL_ERROR "the answers follow the erased types:\n${got_NONE}\n--- with other types\n${got_OTHER}")
endif()
