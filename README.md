# SynapseMFT - SECURE POST QUANTUM FILE TRANSFER CORE LIB
The sources and the project are released under GPL-3.0 and open-sources. This is a beta version -  work in progress....
www.ctronik.com for other info and tools.

-SynapseMFT (LDP - Legal Document Protocol)
Post Quantum and Secure Protocol LDP for Managed File Transfer MFT, one on the most secure
and faster protocol existent on the market actually, 
Cross platform (Windows-Linux-MacOsx) and native C++ implementation real time. 
Read the README.MD file under LDP folder for details. /ldp/README.MD

Enjoy to try this library and use SDK to develop with this new protocol, Enjoy with new CyberSecurity ERA!

CTronik Studio www.ctronik.com (ctronikstudio@gmail.com)

******************************************************************************************


History fix:

18-12-2026 fixed MACOSX build of ldp


-MACOSX BUILD (CHANGE YOUR PATHS)

cd /Users/ctronikstudio/Projects/SynapseMFT/ldp
rm -rf build
cmake -S . -B build \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_OSX_ARCHITECTURES="x86_64" \
  -DCMAKE_OSX_DEPLOYMENT_TARGET=11.0 \
  -DLIBSODIUM_INCLUDE_DIR="/usr/local/var/homebrew/tmp/.cellar/libsodium/1.0.22/include" \
  -DLIBSODIUM_LIBRARY="/usr/local/var/homebrew/tmp/.cellar/libsodium/1.0.22/lib/libsodium.dylib"
cmake --build build --target ldp1_tests -j"$(sysctl -n hw.ncpu)"
