#pragma once

#include <cstdint>
#include <string>
#include <vector>

std::string ldp_hex(const uint8_t* data, size_t len);
bool ldp_unhex(const std::string& hex, std::vector<uint8_t>& out);
std::vector<uint8_t> ldp_read_file(const std::string& path);
void ldp_write_file(const std::string& path, const uint8_t* data, size_t len);
std::string ldp_join(const std::string& root, const std::string& rel);
bool ldp_safe_rel(const std::string& rel);
void ldp_ensure_dir(const std::string& path);
std::string ldp_sha256_hex(const uint8_t* data, size_t len);

void ldp_put_u16(std::vector<uint8_t>& out, uint16_t value);
void ldp_put_u32(std::vector<uint8_t>& out, uint32_t value);
void ldp_put_str(std::vector<uint8_t>& out, const std::string& value);
uint16_t ldp_get_u16(const uint8_t*& p, const uint8_t* end);
uint32_t ldp_get_u32(const uint8_t*& p, const uint8_t* end);
std::string ldp_get_str(const uint8_t*& p, const uint8_t* end);

constexpr uint8_t kCtlPut = 1;
constexpr uint8_t kCtlGet = 2;
constexpr uint8_t kCtlList = 3;
constexpr uint8_t kCtlTransfer = 4;
constexpr uint8_t kCtlStatus = 5;
constexpr uint8_t kCtlHash = 6;
constexpr uint8_t kCtlMkdir = 7;
