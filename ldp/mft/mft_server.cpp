#include "LDP1Session.h"
#include "Ldp1UdpTransport.h"
#include "ldp_mft_common.h"
#include "pq/mldsa65.h"

#include <sodium.h>

#include <atomic>
#include <cstring>
#include <fstream>
#include <iostream>
#include <map>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

#ifdef _WIN32
#include <windows.h>
#endif

namespace {

struct Peer {
    std::string host;
    uint16_t data_port = 0;
    uint16_t out_port = 0;
    std::vector<uint8_t> pk;
};

struct NodeConfig {
    std::string id = "1";
    std::string root;
    std::string bind = "127.0.0.1";
    uint16_t data_port = 9101;
    uint16_t ctrl_port = 9201;
    uint16_t out_port = 10101;
    std::map<std::string, Peer> peers;
};

std::atomic<bool> g_running{true};

std::vector<uint8_t> load_or_create_key(const std::string& pk_path, const std::string& sk_path, std::vector<uint8_t>& pk) {
    pk.assign(LDP_MLDSA65_PUBLICKEY, 0);
    std::vector<uint8_t> sk(LDP_MLDSA65_SECRETKEY);
    try {
        auto pk_bytes = ldp_read_file(pk_path);
        auto sk_bytes = ldp_read_file(sk_path);
        if (pk_bytes.size() != pk.size() || sk_bytes.size() != sk.size()) throw std::runtime_error("bad key size");
        pk = std::move(pk_bytes);
        return sk_bytes;
    } catch (...) {
        if (ldp_mldsa65_keypair(pk.data(), sk.data()) != 0) throw std::runtime_error("keypair failed");
        ldp_write_file(pk_path, pk.data(), pk.size());
        ldp_write_file(sk_path, sk.data(), sk.size());
        return sk;
    }
}

void write_text(const std::string& path, const std::string& text) {
    ldp_write_file(path, reinterpret_cast<const uint8_t*>(text.data()), text.size());
}

void load_peers(NodeConfig& cfg) {
    std::ifstream in(ldp_join(cfg.root, "peers.map"));
    std::string id, host, pkhex;
    uint16_t data_port = 0, out_port = 0;
    while (in >> id >> host >> data_port >> out_port >> pkhex) {
        Peer peer;
        peer.host = host;
        peer.data_port = data_port;
        peer.out_port = out_port;
        if (!ldp_unhex(pkhex, peer.pk) || peer.pk.size() != LDP_MLDSA65_PUBLICKEY) {
            throw std::runtime_error("invalid peer key");
        }
        cfg.peers[id] = std::move(peer);
    }
}

const Peer* peer_by_source(const NodeConfig& cfg, const std::string& host, uint16_t port) {
    for (const auto& item : cfg.peers) {
        if (item.second.host == host && item.second.out_port == port) return &item.second;
    }
    return nullptr;
}

std::vector<uint8_t> wrap_file(const std::string& path, const std::string& transfer_id, const std::vector<uint8_t>& bytes) {
    std::vector<uint8_t> out;
    const char* magic = "LDPFILE1";
    out.insert(out.end(), magic, magic + 8);
    ldp_put_str(out, path);
    ldp_put_str(out, transfer_id);
    uint8_t hash[32];
    crypto_hash_sha256(hash, bytes.data(), bytes.size());
    out.insert(out.end(), hash, hash + 32);
    ldp_put_u32(out, static_cast<uint32_t>(bytes.size()));
    out.insert(out.end(), bytes.begin(), bytes.end());
    return out;
}

void unwrap_and_store(const NodeConfig& cfg, const std::vector<uint8_t>& payload) {
    if (payload.size() < 8 || std::memcmp(payload.data(), "LDPFILE1", 8) != 0) {
        throw std::runtime_error("invalid file envelope");
    }
    const uint8_t* p = payload.data() + 8;
    const uint8_t* end = payload.data() + payload.size();
    std::string path = ldp_get_str(p, end);
    std::string transfer_id = ldp_get_str(p, end);
    if (end - p < 36) throw std::runtime_error("truncated file envelope");
    uint8_t expect[32];
    std::memcpy(expect, p, 32);
    p += 32;
    uint32_t size = ldp_get_u32(p, end);
    if (static_cast<size_t>(end - p) != size) throw std::runtime_error("file size mismatch");
    uint8_t actual[32];
    crypto_hash_sha256(actual, p, size);
    if (sodium_memcmp(expect, actual, 32) != 0) throw std::runtime_error("file hash mismatch");
    if (!ldp_safe_rel(path)) throw std::runtime_error("unsafe path");
    ldp_write_file(ldp_join(cfg.root, path), p, size);
    if (!transfer_id.empty()) {
        ldp_ensure_dir(ldp_join(cfg.root, "ghost"));
        auto ghost = ldp_join(cfg.root, "ghost/" + transfer_id);
        ldp_ensure_dir(ghost);
        auto name = path.substr(path.find_last_of("/\\") + 1);
        ldp_write_file(ldp_join(ghost, name), p, size);
    }
}

std::vector<uint8_t> ok_payload(const std::vector<uint8_t>& body) {
    std::vector<uint8_t> out{1};
    out.insert(out.end(), body.begin(), body.end());
    return out;
}

std::vector<uint8_t> err_payload(const std::string& message) {
    std::vector<uint8_t> out{0};
    ldp_put_str(out, message);
    return out;
}

std::vector<uint8_t> handle_control(NodeConfig& cfg, const std::vector<uint8_t>& identity_sk, const std::vector<uint8_t>& req, uint16_t& reply_port) {
    if (req.size() < 3) return err_payload("empty control");
    const uint8_t* p = req.data();
    const uint8_t* end = req.data() + req.size();
    reply_port = ldp_get_u16(p, end);
    uint8_t op = *p++;
    try {
        if (op == kCtlStatus) {
            std::vector<uint8_t> body;
            ldp_put_str(body, "LDP-1 HybridPq1");
            ldp_put_u16(body, cfg.data_port);
            ldp_put_u16(body, cfg.ctrl_port);
            return ok_payload(body);
        }
        if (op == kCtlMkdir) {
            auto path = ldp_get_str(p, end);
            if (!ldp_safe_rel(path)) throw std::runtime_error("unsafe path");
            ldp_ensure_dir(ldp_join(cfg.root, path));
            return ok_payload({});
        }
        if (op == kCtlPut) {
            auto path = ldp_get_str(p, end);
            if (!ldp_safe_rel(path)) throw std::runtime_error("unsafe path");
            uint32_t size = ldp_get_u32(p, end);
            if (static_cast<size_t>(end - p) != size) throw std::runtime_error("put size mismatch");
            ldp_write_file(ldp_join(cfg.root, path), p, size);
            std::vector<uint8_t> body;
            ldp_put_str(body, ldp_sha256_hex(p, size));
            return ok_payload(body);
        }
        if (op == kCtlGet || op == kCtlHash) {
            auto path = ldp_get_str(p, end);
            if (!ldp_safe_rel(path)) throw std::runtime_error("unsafe path");
            auto bytes = ldp_read_file(ldp_join(cfg.root, path));
            std::vector<uint8_t> body;
            ldp_put_str(body, ldp_sha256_hex(bytes.data(), bytes.size()));
            if (op == kCtlGet) {
                ldp_put_u32(body, static_cast<uint32_t>(bytes.size()));
                body.insert(body.end(), bytes.begin(), bytes.end());
            }
            return ok_payload(body);
        }
        if (op == kCtlList) {
            auto path = ldp_get_str(p, end);
            if (!ldp_safe_rel(path)) throw std::runtime_error("unsafe path");
            std::vector<uint8_t> body;
#ifdef _WIN32
            WIN32_FIND_DATAA fd{};
            HANDLE h = FindFirstFileA((ldp_join(cfg.root, path) + "/*").c_str(), &fd);
            if (h != INVALID_HANDLE_VALUE) {
                do {
                    if (std::strcmp(fd.cFileName, ".") && std::strcmp(fd.cFileName, "..")) ldp_put_str(body, fd.cFileName);
                } while (FindNextFileA(h, &fd));
                FindClose(h);
            }
#endif
            return ok_payload(body);
        }
        if (op == kCtlTransfer) {
            auto dest_id = ldp_get_str(p, end);
            auto src_path = ldp_get_str(p, end);
            auto dest_path = ldp_get_str(p, end);
            auto transfer_id = ldp_get_str(p, end);
            if (!ldp_safe_rel(src_path) || !ldp_safe_rel(dest_path)) throw std::runtime_error("unsafe path");
            auto peer = cfg.peers.find(dest_id);
            if (peer == cfg.peers.end()) throw std::runtime_error("peer not admitted");
            auto bytes = ldp_read_file(ldp_join(cfg.root, src_path));
            ldp_ensure_dir(ldp_join(cfg.root, "ghost"));
            auto ghost_dir = ldp_join(cfg.root, "ghost/" + transfer_id);
            ldp_ensure_dir(ghost_dir);
            auto name = src_path.substr(src_path.find_last_of("/\\") + 1);
            ldp_write_file(ldp_join(ghost_dir, name), bytes.data(), bytes.size());
            auto envelope = wrap_file(dest_path, transfer_id, bytes);
            Ldp1UdpTransport transport;
            transport.bind_local(cfg.bind, cfg.out_port);
            transport.set_peer(peer->second.host, peer->second.data_port);
            Ldp1Session session(Ldp1Session::Role::Client, Ldp1Session::Profile::HybridPq1, transport, 800);
            session.set_identity(identity_sk.data(), peer->second.pk.data());
            session.handshake();
            session.send_all(envelope, 16 * 1024, 8);
            std::vector<uint8_t> body;
            ldp_put_str(body, ldp_sha256_hex(bytes.data(), bytes.size()));
            ldp_put_u32(body, static_cast<uint32_t>(bytes.size()));
            return ok_payload(body);
        }
        return err_payload("unknown opcode");
    } catch (const std::exception& ex) {
        return err_payload(ex.what());
    }
}

}  // namespace

int main(int argc, char** argv) {
    try {
        if (sodium_init() < 0) throw std::runtime_error("sodium_init failed");
        NodeConfig cfg;
        cfg.root = "nodes/node-1";
        for (int i = 1; i < argc; ++i) {
            std::string arg = argv[i];
            auto next = [&]() { return std::string(argv[++i]); };
            if (arg == "--id") cfg.id = next();
            else if (arg == "--root") cfg.root = next();
            else if (arg == "--bind") cfg.bind = next();
            else if (arg == "--data-port") cfg.data_port = static_cast<uint16_t>(std::stoi(next()));
            else if (arg == "--ctrl-port") cfg.ctrl_port = static_cast<uint16_t>(std::stoi(next()));
            else if (arg == "--out-port") cfg.out_port = static_cast<uint16_t>(std::stoi(next()));
        }
        if (cfg.out_port == 10101 && cfg.data_port != 9101) cfg.out_port = static_cast<uint16_t>(cfg.data_port + 1000);
        ldp_ensure_dir(cfg.root);
        for (const char* folder : {"inbox", "outbox", "quarantine", "archive", "ghost"}) {
            ldp_ensure_dir(ldp_join(cfg.root, folder));
        }
        std::vector<uint8_t> identity_pk, ctrl_pk;
        auto identity_sk = load_or_create_key(ldp_join(cfg.root, "identity.pk"), ldp_join(cfg.root, "identity.sk"), identity_pk);
        auto ctrl_sk = load_or_create_key(ldp_join(cfg.root, "ctrl.pk"), ldp_join(cfg.root, "ctrl.sk"), ctrl_pk);
        load_peers(cfg);
        write_text(ldp_join(cfg.root, "identity.hex"), ldp_hex(identity_pk.data(), identity_pk.size()));
        write_text(ldp_join(cfg.root, "ctrl.hex"), ldp_hex(ctrl_pk.data(), ctrl_pk.size()));

        std::thread data_thread([&]() {
            Ldp1UdpTransport listener;
            listener.bind_local(cfg.bind, cfg.data_port);
            std::cout << "MFT data LDP-1 " << cfg.bind << ":" << listener.local_port() << std::endl;
            while (g_running) {
                if (!listener.wait_datagram(400)) continue;
                const Peer* peer = peer_by_source(cfg, listener.peer_host(), listener.peer_port());
                if (!peer) {
                    std::cerr << "rejected non-admitted peer " << listener.peer_host() << ":" << listener.peer_port() << std::endl;
                    continue;
                }
                try {
                    listener.set_peer(listener.peer_host(), listener.peer_port());
                    Ldp1Session session(Ldp1Session::Role::Server, Ldp1Session::Profile::HybridPq1, listener, 800);
                    session.set_identity(identity_sk.data(), peer->pk.data());
                    session.handshake();
                    unwrap_and_store(cfg, session.receive_all(5000));
                    std::cout << "stored LDP-1 file from " << listener.peer_host() << std::endl;
                } catch (const std::exception& ex) {
                    std::cerr << "data error: " << ex.what() << std::endl;
                }
            }
        });

        Ldp1UdpTransport ctrl;
        ctrl.bind_local(cfg.bind, cfg.ctrl_port);
        std::cout << "MFT control LDP-1 " << cfg.bind << ":" << ctrl.local_port() << std::endl;
        std::cout << "MFT node " << cfg.id << " ready" << std::endl;
        while (g_running) {
            if (!ctrl.wait_datagram(400)) continue;
            try {
                ctrl.set_peer(ctrl.peer_host(), ctrl.peer_port());
                Ldp1Session session(Ldp1Session::Role::Server, Ldp1Session::Profile::HybridPq1, ctrl, 800);
                session.set_identity(identity_sk.data(), ctrl_pk.data());
                session.handshake();
                auto req = session.receive_all(5000);
                uint16_t reply_port = 0;
                auto resp = handle_control(cfg, identity_sk, req, reply_port);
                Ldp1UdpTransport reply;
                reply.bind_local(cfg.bind, 0);
                reply.set_peer(ctrl.peer_host(), reply_port);
                Ldp1Session back(Ldp1Session::Role::Client, Ldp1Session::Profile::HybridPq1, reply, 800);
                back.set_identity(identity_sk.data(), ctrl_pk.data());
                back.handshake();
                back.send_all(resp, 16 * 1024, 0);
            } catch (const std::exception& ex) {
                std::cerr << "control error: " << ex.what() << std::endl;
            }
        }
        data_thread.join();
        sodium_memzero(identity_sk.data(), identity_sk.size());
        sodium_memzero(ctrl_sk.data(), ctrl_sk.size());
        return 0;
    } catch (const std::exception& ex) {
        std::cerr << "mft server failed: " << ex.what() << std::endl;
        return 1;
    }
}
