#include "LDP1Session.h"
#include "Ldp1UdpTransport.h"
#include "pq/mldsa65.h"

#include <sodium.h>

#include <chrono>
#include <iostream>
#include <thread>
#include <vector>

int main() {
    if (sodium_init() < 0) return 1;
    uint8_t client_pk[LDP_MLDSA65_PUBLICKEY]{};
    uint8_t client_sk[LDP_MLDSA65_SECRETKEY]{};
    uint8_t server_pk[LDP_MLDSA65_PUBLICKEY]{};
    uint8_t server_sk[LDP_MLDSA65_SECRETKEY]{};
    if (ldp_mldsa65_keypair(client_pk, client_sk) != 0 || ldp_mldsa65_keypair(server_pk, server_sk) != 0) return 1;

    Ldp1UdpTransport server_transport;
    server_transport.bind_local("127.0.0.1", 0);
    const uint16_t port = server_transport.local_port();
    std::vector<uint8_t> received;
    std::string error;
    std::thread server([&]() {
        try {
            if (!server_transport.wait_datagram(3000)) throw std::runtime_error("no datagram");
            server_transport.set_peer(server_transport.peer_host(), server_transport.peer_port());
            Ldp1Session session(Ldp1Session::Role::Server, Ldp1Session::Profile::HybridPq1, server_transport, 800);
            session.set_identity(server_sk, client_pk);
            session.handshake();
            received = session.receive_all(4000);
        } catch (const std::exception& ex) {
            error = ex.what();
        }
    });

    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    Ldp1UdpTransport client_transport;
    client_transport.bind_local("127.0.0.1", 0);
    client_transport.set_peer("127.0.0.1", port);
    Ldp1Session client(Ldp1Session::Role::Client, Ldp1Session::Profile::HybridPq1, client_transport, 800);
    client.set_identity(client_sk, server_pk);
    client.handshake();
    std::vector<uint8_t> payload{'L', 'D', 'P', '-', '1', ' ', 'U', 'D', 'P'};
    client.send_all(payload, 16 * 1024, 0);
    server.join();
    if (!error.empty()) {
        std::cerr << error << "\n";
        return 1;
    }
    if (received != payload) {
        std::cerr << "udp payload mismatch\n";
        return 1;
    }
    std::cout << "ldp1 udp hybrid transfer passed\n";
    return 0;
}
