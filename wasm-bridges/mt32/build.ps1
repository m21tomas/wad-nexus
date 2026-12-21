$ErrorActionPreference = "Stop"

# Run inside wasm-bridges/mt32 after activating Emscripten (emsdk_env.ps1)
em++ -O3 -std=c++17 '@sources.rsp' `
  -I mt32 `
  -I . `
  -s WASM=1 `
  '-sEXPORTED_FUNCTIONS=_malloc,_free' `
  '-sEXPORTED_RUNTIME_METHODS=ccall,cwrap,HEAPU8,HEAPF32' `
  -s ALLOW_MEMORY_GROWTH=1 `
  -o mt32emu.js

# Copy mt32emu.js and mt32emu.wasm to ../../wad-nexus-frontend/public/mt32/
