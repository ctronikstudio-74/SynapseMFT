#include "ldp_mft_common.h"

#include <sodium.h>

#include <fstream>
#include <iterator>
#include <stdexcept>

#ifdef _WIN32
#include <direct.h>
#else
#include <sys/stat.h>
#endif

std::string ldp_hex(const uint8_t* data, size_t len) {
    static const char* kHex = "0123456789abcdef";
    std::string out(len * 2, '0');
    for (size_t i = 0; i < len; ++i) {
        out[i * 2] = kHex[data[i] >> 4];
        out[i * 2 + 1] = kHex[data[i] & 0x0f];
    }
    return out;
}

bool ldp_unhex(const std::string& hex, std::vector<uint8_t>& out) {
    if (hex.size() % 2) return false;
    out.resize(hex.size() / 2);
    auto nibble = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        return -1;
    };
    for (size_t i = 0; i < out.size(); ++i) {
        int hi = nibble(hex[i * 2]);
        int lo = nibble(hex[i * 2 + 1]);
        if (hi < 0 || lo < 0) return false;
        out[i] = static_cast<uint8_t>((hi << 4) | lo);
    }
    return true;
}

std::vector<uint8_t> ldp_read_file(const std::string& path) {
    std::ifstream in(path, std::ios::binary);
    if (!in) throw std::runtime_error("file read failed");
    return std::vector<uint8_t>((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
}

void ldp_write_file(const std::string& path, const uint8_t* data, size_t len) {
    std::ofstream out(path, std::ios::binary | std::ios::trunc);
    if (!out) throw std::runtime_error("file write failed");
    out.write(reinterpret_cast<const char*>(data), static_cast<std::streamsize>(len));
}

std::string ldp_join(const std::string& root, const std::string& rel) {
    std::string clean = rel;
    while (!clean.empty() && (clean[0] == '/' || clean[0] == '\\')) clean.erase(clean.begin());
    std::string out = root;
    if (!out.empty() && out.back() != '/' && out.back() != '\\') out.push_back('/');
    for (char c : clean) out.push_back(c == '\\' ? '/' : c);
    return out;
}

bool ldp_safe_rel(const std::string& rel) {
    if (rel.find("..") != std::string::npos) return false;
    if (rel.find(':') != std::string::npos) return false;
    return true;
}

void ldp_ensure_dir(const std::string& path) {
#ifdef _WIN32
    _mkdir(path.c_str());
#else
    mkdir(path.c_str(), 0700);
#endif
}

std::string ldp_sha256_hex(const uint8_t* data, size_t len) {
    uint8_t hash[32];
    crypto_hash_sha256(hash, data, len);
    return ldp_hex(hash, 32);
}

void ldp_put_u16(std::vector<uint8_t>& out, uint16_t value) {
    out.push_back(static_cast<uint8_t>(value >> 8));
    out.push_back(static_cast<uint8_t>(value & 0xff));
}

void ldp_put_u32(std::vector<uint8_t>& out, uint32_t value) {
    out.push_back(static_cast<uint8_t>(value >> 24));
    out.push_back(static_cast<uint8_t>(value >> 16));
    out.push_back(static_cast<uint8_t>(value >> 8));
    out.push_back(static_cast<uint8_t>(value & 0xff));
}

void ldp_put_str(std::vector<uint8_t>& out, const std::string& value) {
    if (value.size() > 65535) throw std::runtime_error("string too long");
    ldp_put_u16(out, static_cast<uint16_t>(value.size()));
    out.insert(out.end(), value.begin(), value.end());
}

uint16_t ldp_get_u16(const uint8_t*& p, const uint8_t* end) {
    if (end - p < 2) throw std::runtime_error("truncated control");
    uint16_t v = static_cast<uint16_t>((p[0] << 8) | p[1]);
    p += 2;
    return v;
}

uint32_t ldp_get_u32(const uint8_t*& p, const uint8_t* end) {
    if (end - p < 4) throw std::runtime_error("truncated control");
    uint32_t v = (uint32_t(p[0]) << 24) | (uint32_t(p[1]) << 16) | (uint32_t(p[2]) << 8) | uint32_t(p[3]);
    p += 4;
    return v;
}

std::string ldp_get_str(const uint8_t*& p, const uint8_t* end) {
    uint16_t n = ldp_get_u16(p, end);
    if (end - p < n) throw std::runtime_error("truncated control string");
    std::string s(reinterpret_cast<const char*>(p), n);
    p += n;
    return s;
}
