#include "LDP1Session.h"
#include "Ldp1UdpTransport.h"
#include "ldp_mft_common.h"
#include "pq/mldsa65.h"

#include <sodium.h>

#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

std::vector<uint8_t> rpc(const std::string& host, uint16_t port, const std::vector<uint8_t>& ctrl_sk,
                         const std::vector<uint8_t>& node_pk, std::vector<uint8_t> req) {
    Ldp1UdpTransport reply;
    reply.bind_local("127.0.0.1", 0);
    std::vector<uint8_t> framed;
    ldp_put_u16(framed, reply.local_port());
    framed.insert(framed.end(), req.begin(), req.end());
    Ldp1UdpTransport transport;
    transport.bind_local("127.0.0.1", 0);
    transport.set_peer(host, port);
    Ldp1Session session(Ldp1Session::Role::Client, Ldp1Session::Profile::HybridPq1, transport, 800);
    session.set_identity(ctrl_sk.data(), node_pk.data());
    session.handshake();
    session.send_all(framed, 16 * 1024, 0);
    if (!reply.wait_datagram(8000)) throw std::runtime_error("control reply timeout");
    reply.set_peer(reply.peer_host(), reply.peer_port());
    Ldp1Session inbound(Ldp1Session::Role::Server, Ldp1Session::Profile::HybridPq1, reply, 800);
    inbound.set_identity(ctrl_sk.data(), node_pk.data());
    inbound.handshake();
    auto resp = inbound.receive_all(8000);
    if (resp.empty() || resp[0] != 1) {
        std::string message = "control failed";
        if (resp.size() > 1) {
            const uint8_t* p = resp.data() + 1;
            message = ldp_get_str(p, resp.data() + resp.size());
        }
        throw std::runtime_error(message);
    }
    return std::vector<uint8_t>(resp.begin() + 1, resp.end());
}

}  // namespace

int main(int argc, char** argv) {
    try {
        if (sodium_init() < 0) throw std::runtime_error("sodium_init failed");
        if (argc < 5) {
            std::cerr << "usage: ldp_mft_cli <root> <host> <ctrl-port> <op> ...\n";
            return 2;
        }
        std::string root = argv[1];
        std::string host = argv[2];
        uint16_t port = static_cast<uint16_t>(std::stoi(argv[3]));
        std::string op = argv[4];
        auto ctrl_sk = ldp_read_file(ldp_join(root, "ctrl.sk"));
        auto node_pk = ldp_read_file(ldp_join(root, "identity.pk"));
        if (ctrl_sk.size() != LDP_MLDSA65_SECRETKEY || node_pk.size() != LDP_MLDSA65_PUBLICKEY) {
            throw std::runtime_error("invalid node keys");
        }
        std::vector<uint8_t> req;
        if (op == "status") {
            req.push_back(kCtlStatus);
            auto body = rpc(host, port, ctrl_sk, node_pk, req);
            const uint8_t* p = body.data();
            std::cout << ldp_get_str(p, body.data() + body.size()) << "\n";
        } else if (op == "put") {
            if (argc < 7) throw std::runtime_error("put <remote> <local>");
            auto bytes = ldp_read_file(argv[6]);
            req.push_back(kCtlPut);
            ldp_put_str(req, argv[5]);
            ldp_put_u32(req, static_cast<uint32_t>(bytes.size()));
            req.insert(req.end(), bytes.begin(), bytes.end());
            auto body = rpc(host, port, ctrl_sk, node_pk, req);
            const uint8_t* p = body.data();
            std::cout << ldp_get_str(p, body.data() + body.size()) << "\n";
        } else if (op == "hash") {
            req.push_back(kCtlHash);
            ldp_put_str(req, argv[5]);
            auto body = rpc(host, port, ctrl_sk, node_pk, req);
            const uint8_t* p = body.data();
            std::cout << ldp_get_str(p, body.data() + body.size()) << "\n";
        } else if (op == "transfer") {
            if (argc < 9) throw std::runtime_error("transfer <dest-id> <src> <dest> <xfer-id>");
            req.push_back(kCtlTransfer);
            ldp_put_str(req, argv[5]);
            ldp_put_str(req, argv[6]);
            ldp_put_str(req, argv[7]);
            ldp_put_str(req, argv[8]);
            auto body = rpc(host, port, ctrl_sk, node_pk, req);
            const uint8_t* p = body.data();
            auto checksum = ldp_get_str(p, body.data() + body.size());
            auto size = ldp_get_u32(p, body.data() + body.size());
            std::cout << checksum << " " << size << "\n";
        } else if (op == "mkdir") {
            req.push_back(kCtlMkdir);
            ldp_put_str(req, argv[5]);
            rpc(host, port, ctrl_sk, node_pk, req);
            std::cout << "ok\n";
        } else {
            throw std::runtime_error("unknown op");
        }
        sodium_memzero(ctrl_sk.data(), ctrl_sk.size());
        return 0;
    } catch (const std::exception& ex) {
        std::cerr << ex.what() << "\n";
        return 1;
    }
}
