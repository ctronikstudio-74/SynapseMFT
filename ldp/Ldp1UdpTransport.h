#pragma once

#include "LDP1Session.h"

#include <cstdint>
#include <string>

// UDP transport for LDP-1 datagrams. Bind a local port, then either pin a peer
// or learn the peer from the first accepted datagram.
class Ldp1UdpTransport : public Ldp1Transport {
public:
    Ldp1UdpTransport();
    ~Ldp1UdpTransport() override;

    Ldp1UdpTransport(const Ldp1UdpTransport&) = delete;
    Ldp1UdpTransport& operator=(const Ldp1UdpTransport&) = delete;

    void bind_local(const std::string& host, uint16_t port);
    void set_peer(const std::string& host, uint16_t port);
    bool wait_datagram(int timeout_ms);
    std::string peer_host() const { return peer_host_; }
    uint16_t peer_port() const { return peer_port_; }
    uint16_t local_port() const { return local_port_; }

    void send(std::vector<uint8_t> datagram) override;
    bool recv(std::vector<uint8_t>& datagram, int timeout_ms) override;

    static bool looks_like_ldp1(const uint8_t* data, size_t len);

private:
    void ensure_wsa();
    bool recv_into(std::vector<uint8_t>& datagram, int timeout_ms, bool remember_peer);

    uintptr_t sock_ = ~uintptr_t(0);
    uint16_t local_port_ = 0;
    std::string peer_host_;
    uint16_t peer_port_ = 0;
    std::vector<uint8_t> pending_;
    bool have_pending_ = false;
};
