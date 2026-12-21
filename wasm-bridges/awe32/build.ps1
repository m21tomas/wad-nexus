$ErrorActionPreference = "Stop"

# Run from the root of turican0/AWE32Emu at commit 01e49de653a0db830820994fe5b01d4ca7426657
# after activating Emscripten (emsdk_env.ps1) and copying
# AWE32Emu_wasm_bridge_v4.cpp into AWE32Emu/src/.

emcc -O3 -DAWE32EMU_WITH_86BOX -IAWE32Emu/src -IAWE32Emu/src/86box/include `
  -c AWE32Emu/src/86box/snd_emu8k.c -o snd_emu8k.o

em++ -O3 -std=c++17 -DAWE32EMU_WITH_86BOX -IAWE32Emu/src -IAWE32Emu/src/86box/include `
  AWE32Emu/src/AWE32Emu_wasm_bridge_v4.cpp `
  AWE32Emu/src/Synth.cpp `
  AWE32Emu/src/SoundFont.cpp `
  AWE32Emu/src/SoundFontExport.cpp `
  AWE32Emu/src/Emu8000.cpp `
  AWE32Emu/src/Emu8000Box.cpp `
  AWE32Emu/src/I18n.cpp `
  AWE32Emu/src/XmiFile.cpp `
  snd_emu8k.o `
  -s WASM=1 `
  -s MODULARIZE=1 `
  -s EXPORT_ES6=1 `
  -s ALLOW_MEMORY_GROWTH=1 `
  -s INITIAL_MEMORY=33554432 `
  -s FORCE_FILESYSTEM=1 `
  -s EXPORTED_FUNCTIONS='["_malloc","_free"]' `
  -s EXPORTED_RUNTIME_METHODS='["FS","HEAPU8","HEAPU32","HEAPF32","cwrap","ccall","UTF8ToString","stringToUTF8","lengthBytesUTF8"]' `
  -o awe32emu.js

# Copy awe32emu.js and awe32emu.wasm to wad-nexus-frontend/public/awe32/
