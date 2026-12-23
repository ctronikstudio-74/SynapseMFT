#include "Ldp1UdpTransport.h"

#include <cstring>
#include <stdexcept>
#include <vector>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#pragma comment(lib, "ws2_32.lib")
using socklen_t = int;
#else
#include <arpa/inet.h>
#include <fcntl.h>
#include <netdb.h>
#include <sys/socket.h>
#include <unistd.h>
#endif

namespace {

void fail(const char* message) {
    throw std::runtime_error(message);
}

}  // namespace

Ldp1UdpTransport::Ldp1UdpTransport() {
    ensure_wsa();
}

Ldp1UdpTransport::~Ldp1UdpTransport() {
    if (sock_ != ~uintptr_t(0)) {
#ifdef _WIN32
        closesocket(static_cast<SOCKET>(sock_));
#else
        close(static_cast<int>(sock_));
#endif
        sock_ = ~uintptr_t(0);
    }
}

void Ldp1UdpTransport::ensure_wsa() {
#ifdef _WIN32
    static bool ready = false;
    if (!ready) {
        WSADATA data{};
        if (WSAStartup(MAKEWORD(2, 2), &data) != 0) fail("WSAStartup failed");
        ready = true;
    }
#endif
}

void Ldp1UdpTransport::bind_local(const std::string& host, uint16_t port) {
#ifdef _WIN32
    SOCKET s = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (s == INVALID_SOCKET) fail("UDP socket failed");
    sock_ = static_cast<uintptr_t>(s);
#else
    int s = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (s < 0) fail("UDP socket failed");
    sock_ = static_cast<uintptr_t>(s);
#endif
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(port);
    if (host.empty() || host == "0.0.0.0") {
        addr.sin_addr.s_addr = htonl(INADDR_ANY);
    } else if (inet_pton(AF_INET, host.c_str(), &addr.sin_addr) != 1) {
        fail("invalid bind address");
    }
    if (bind(
#ifdef _WIN32
            static_cast<SOCKET>(sock_),
#else
            static_cast<int>(sock_),
#endif
            reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0) {
        fail("UDP bind failed");
    }
    sockaddr_in bound{};
    socklen_t bound_len = sizeof(bound);
    getsockname(
#ifdef _WIN32
        static_cast<SOCKET>(sock_),
#else
        static_cast<int>(sock_),
#endif
        reinterpret_cast<sockaddr*>(&bound), &bound_len);
    local_port_ = ntohs(bound.sin_port);
}

void Ldp1UdpTransport::set_peer(const std::string& host, uint16_t port) {
    peer_host_ = host;
    peer_port_ = port;
}

bool Ldp1UdpTransport::looks_like_ldp1(const uint8_t* data, size_t len) {
    return len >= 8 && data[0] == 'L' && data[1] == 'D' && data[2] == 'P' && data[3] == '1';
}

bool Ldp1UdpTransport::recv_into(std::vector<uint8_t>& datagram, int timeout_ms, bool remember_peer) {
    fd_set fds;
    FD_ZERO(&fds);
#ifdef _WIN32
    SOCKET s = static_cast<SOCKET>(sock_);
#else
    int s = static_cast<int>(sock_);
#endif
    FD_SET(s, &fds);
    timeval tv{};
    tv.tv_sec = timeout_ms / 1000;
    tv.tv_usec = (timeout_ms % 1000) * 1000;
    int ready = select(static_cast<int>(s) + 1, &fds, nullptr, nullptr, timeout_ms < 0 ? nullptr : &tv);
    if (ready <= 0) return false;
    uint8_t buf[65535];
    sockaddr_in from{};
    socklen_t from_len = sizeof(from);
    int n = recvfrom(s, reinterpret_cast<char*>(buf), sizeof(buf), 0, reinterpret_cast<sockaddr*>(&from), &from_len);
    if (n <= 0) return false;
    if (!looks_like_ldp1(buf, static_cast<size_t>(n))) return false;
    if (remember_peer) {
        char host[INET_ADDRSTRLEN]{};
        inet_ntop(AF_INET, &from.sin_addr, host, sizeof(host));
        peer_host_ = host;
        peer_port_ = ntohs(from.sin_port);
    } else if (!peer_host_.empty()) {
        char host[INET_ADDRSTRLEN]{};
        inet_ntop(AF_INET, &from.sin_addr, host, sizeof(host));
        if (peer_host_ != host || peer_port_ != ntohs(from.sin_port)) return false;
    }
    datagram.assign(buf, buf + n);
    return true;
}

bool Ldp1UdpTransport::wait_datagram(int timeout_ms) {
    have_pending_ = recv_into(pending_, timeout_ms, true);
    return have_pending_;
}

void Ldp1UdpTransport::send(std::vector<uint8_t> datagram) {
    if (peer_host_.empty() || peer_port_ == 0) fail("UDP peer not set");
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(peer_port_);
    if (inet_pton(AF_INET, peer_host_.c_str(), &addr.sin_addr) != 1) fail("invalid peer address");
    int n = sendto(
#ifdef _WIN32
        static_cast<SOCKET>(sock_),
#else
        static_cast<int>(sock_),
#endif
        reinterpret_cast<const char*>(datagram.data()), static_cast<int>(datagram.size()), 0,
        reinterpret_cast<sockaddr*>(&addr), sizeof(addr));
    if (n != static_cast<int>(datagram.size())) fail("UDP send failed");
}

bool Ldp1UdpTransport::recv(std::vector<uint8_t>& datagram, int timeout_ms) {
    if (have_pending_) {
        datagram = std::move(pending_);
        have_pending_ = false;
        return true;
    }
    return recv_into(datagram, timeout_ms, peer_host_.empty());
}
