#include "Ldp1UdpTransport.h"

#include <chrono>
#include <fstream>
#include <iostream>
#include <map>
#include <set>
#include <stdexcept>
#include <string>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
using socklen_t = int;
#else
#include <arpa/inet.h>
#include <sys/socket.h>
#endif

namespace {

std::string key_of(const sockaddr_in& addr) {
    char host[INET_ADDRSTRLEN]{};
    inet_ntop(AF_INET, &addr.sin_addr, host, sizeof(host));
    return std::string(host) + ":" + std::to_string(ntohs(addr.sin_port));
}

}  // namespace

int main(int argc, char** argv) {
    try {
#ifdef _WIN32
        WSADATA data{};
        WSAStartup(MAKEWORD(2, 2), &data);
        SOCKET sock = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
#else
        int sock = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
#endif
        std::string bind_host = "127.0.0.1";
        uint16_t listen_port = 9443;
        std::string upstream_host = "127.0.0.1";
        uint16_t upstream_port = 9101;
        std::set<std::string> allow{"127.0.0.1"};
        std::string config;
        for (int i = 1; i < argc; ++i) {
            std::string arg = argv[i];
            auto next = [&]() { return std::string(argv[++i]); };
            if (arg == "--bind") bind_host = next();
            else if (arg == "--listen") listen_port = static_cast<uint16_t>(std::stoi(next()));
            else if (arg == "--upstream-host") upstream_host = next();
            else if (arg == "--upstream-port") upstream_port = static_cast<uint16_t>(std::stoi(next()));
            else if (arg == "--allow") allow.insert(next());
            else if (arg == "--config") config = next();
        }
        if (!config.empty()) {
            std::ifstream in(config);
            std::string key, value;
            while (in >> key >> value) {
                if (key == "allow") allow.insert(value);
                if (key == "upstream_host") upstream_host = value;
                if (key == "upstream_port") upstream_port = static_cast<uint16_t>(std::stoi(value));
                if (key == "listen") listen_port = static_cast<uint16_t>(std::stoi(value));
            }
        }
        sockaddr_in addr{};
        addr.sin_family = AF_INET;
        addr.sin_port = htons(listen_port);
        inet_pton(AF_INET, bind_host.c_str(), &addr.sin_addr);
        if (bind(sock, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0) {
            throw std::runtime_error("gateway bind failed");
        }
        sockaddr_in upstream{};
        upstream.sin_family = AF_INET;
        upstream.sin_port = htons(upstream_port);
        inet_pton(AF_INET, upstream_host.c_str(), &upstream.sin_addr);
        std::cout << "DMZ gateway LDP-1 " << bind_host << ":" << listen_port << " -> " << upstream_host << ":" << upstream_port << std::endl;

        std::map<std::string, sockaddr_in> client_by_upstream_flow;
        sockaddr_in last_client{};
        bool have_client = false;
        std::map<std::string, int> hits;
        auto window = std::chrono::steady_clock::now();

        while (true) {
            uint8_t buf[65535];
            sockaddr_in from{};
            socklen_t from_len = sizeof(from);
            int n = recvfrom(sock, reinterpret_cast<char*>(buf), sizeof(buf), 0, reinterpret_cast<sockaddr*>(&from), &from_len);
            if (n <= 0) continue;
            char host[INET_ADDRSTRLEN]{};
            inet_ntop(AF_INET, &from.sin_addr, host, sizeof(host));
            const bool from_upstream = upstream_host == host && ntohs(from.sin_port) == upstream_port;
            if (!from_upstream) {
                if (!allow.count(host)) {
                    std::cerr << "DMZ deny " << host << std::endl;
                    continue;
                }
                if (!Ldp1UdpTransport::looks_like_ldp1(buf, static_cast<size_t>(n))) {
                    std::cerr << "DMZ drop non LDP-1 from " << host << std::endl;
                    continue;
                }
                auto now = std::chrono::steady_clock::now();
                if (now - window > std::chrono::seconds(1)) {
                    hits.clear();
                    window = now;
                }
                if (++hits[host] > 400) {
                    std::cerr << "DMZ rate limit " << host << std::endl;
                    continue;
                }
                last_client = from;
                have_client = true;
                sendto(sock, reinterpret_cast<char*>(buf), n, 0, reinterpret_cast<sockaddr*>(&upstream), sizeof(upstream));
            } else if (have_client) {
                if (!Ldp1UdpTransport::looks_like_ldp1(buf, static_cast<size_t>(n))) continue;
                sendto(sock, reinterpret_cast<char*>(buf), n, 0, reinterpret_cast<sockaddr*>(&last_client), sizeof(last_client));
            }
            (void)client_by_upstream_flow;
        }
    } catch (const std::exception& ex) {
        std::cerr << "gateway failed: " << ex.what() << std::endl;
        return 1;
    }
}
