cmake_minimum_required(VERSION 3.15)

# Standalone: cmake -S ldp/tests -B ldp/tests/build
# Also consumed by ldp/CMakeLists.txt via add_subdirectory(tests).
if(CMAKE_SOURCE_DIR STREQUAL CMAKE_CURRENT_SOURCE_DIR)
    project(ldp_unit_tests LANGUAGES CXX)
    set(CMAKE_CXX_STANDARD 17)
    set(CMAKE_CXX_STANDARD_REQUIRED ON)
    enable_testing()
endif()

set(LDP_ROOT ${CMAKE_CURRENT_SOURCE_DIR}/..)

add_executable(ldp_unit_tests
    test_packet_and_congestion.cpp
    ${LDP_ROOT}/LDPStructures.cpp
    ${LDP_ROOT}/LDPCongestionControl.cpp
)

target_include_directories(ldp_unit_tests PRIVATE ${LDP_ROOT})

if(MSVC)
    target_compile_options(ldp_unit_tests PRIVATE /W4 /WX-)
else()
    target_compile_options(ldp_unit_tests PRIVATE -Wall -Wextra -Wpedantic)
endif()

add_test(NAME ldp_packet_and_congestion COMMAND ldp_unit_tests)

# Dependencies live in the repository vendor/ tree. third_party/ is only a fallback.
include("${CMAKE_CURRENT_SOURCE_DIR}/../../vendor/SynapseCrypto.cmake")

if(SYNAPSE_CRYPTO_READY)
    enable_language(C)
    add_library(ldp1 STATIC
        ${LDP_ROOT}/LDP1Session.cpp
        ${LDP_ROOT}/Ldp1UdpTransport.cpp
        ${LDP_ROOT}/pq/mlkem768.cpp
        ${LDP_ROOT}/pq/mldsa65.cpp
        ${MLKEM_NATIVE}/mlkem_native.c
        ${MLDSA_NATIVE}/mldsa_native.c
    )
    target_include_directories(ldp1
        PUBLIC ${LDP_ROOT}
        PRIVATE
            ${LDP_ROOT}/pq
            ${SODIUM_INCLUDE}
            ${MLKEM_NATIVE}
            ${MLDSA_NATIVE}
    )
    target_compile_definitions(ldp1 PRIVATE
        LDP_HAVE_MLKEM
        LDP_HAVE_MLDSA
        "MLK_CONFIG_FILE=\"ldp_mlkem_config.h\""
        "MLD_CONFIG_FILE=\"ldp_mldsa_config.h\""
    )
    if(MSVC)
        target_compile_options(ldp1 PRIVATE /W4 /WX- /bigobj)
    else()
        target_compile_options(ldp1 PRIVATE -Wall -Wextra -Wpedantic)
    endif()
    if(WIN32)
        target_link_libraries(ldp1 PUBLIC ${SODIUM_LIBRARY} advapi32 ws2_32)
    else()
        target_link_libraries(ldp1 PUBLIC ${SODIUM_LIBRARY})
    endif()

    add_executable(ldp1_tests test_ldp1.cpp)
    target_include_directories(ldp1_tests PRIVATE ${SODIUM_INCLUDE})
    target_link_libraries(ldp1_tests PRIVATE ldp1)
    add_custom_command(TARGET ldp1_tests POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E copy_if_different ${SODIUM_DLL} $<TARGET_FILE_DIR:ldp1_tests>
        VERBATIM)
    add_test(NAME ldp1_session COMMAND ldp1_tests)

    add_executable(ldp1_udp_tests test_ldp1_udp.cpp)
    target_include_directories(ldp1_udp_tests PRIVATE ${SODIUM_INCLUDE})
    target_link_libraries(ldp1_udp_tests PRIVATE ldp1)
    add_custom_command(TARGET ldp1_udp_tests POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E copy_if_different ${SODIUM_DLL} $<TARGET_FILE_DIR:ldp1_udp_tests>
        VERBATIM)
    add_test(NAME ldp1_udp COMMAND ldp1_udp_tests)

    add_library(ldp_mft STATIC ${LDP_ROOT}/mft/ldp_mft_common.cpp)
    target_include_directories(ldp_mft PUBLIC ${LDP_ROOT} ${LDP_ROOT}/mft PRIVATE ${SODIUM_INCLUDE})
    target_link_libraries(ldp_mft PUBLIC ldp1)

    add_executable(ldp_mft_server ${LDP_ROOT}/mft/mft_server.cpp)
    target_include_directories(ldp_mft_server PRIVATE ${SODIUM_INCLUDE})
    target_link_libraries(ldp_mft_server PRIVATE ldp_mft)
    add_executable(ldp_mft_cli ${LDP_ROOT}/mft/mft_cli.cpp)
    target_include_directories(ldp_mft_cli PRIVATE ${SODIUM_INCLUDE})
    target_link_libraries(ldp_mft_cli PRIVATE ldp_mft)
    add_executable(ldp_dmz_gateway ${LDP_ROOT}/mft/dmz_gateway.cpp)
    target_include_directories(ldp_dmz_gateway PRIVATE ${SODIUM_INCLUDE})
    target_link_libraries(ldp_dmz_gateway PRIVATE ldp1)
    foreach(tool ldp_mft_server ldp_mft_cli ldp_dmz_gateway)
        add_custom_command(TARGET ${tool} POST_BUILD
            COMMAND ${CMAKE_COMMAND} -E copy_if_different ${SODIUM_DLL} $<TARGET_FILE_DIR:${tool}>
            VERBATIM)
    endforeach()
else()
    message(STATUS "LDP-1 dependencies not found; ldp1 will not be built. See README.md.")
endif()
