/**
 * @file sc55_bridge.cpp
 * @brief WebAssembly C++ bridge for Nuked-SC55 emulator, exposing functions to TypeScript.
 * @note All comments and explanations are written in English per specifications.
 */

#include <emscripten.h>
#include <emscripten/bind.h>
#include <vector>
#include <memory>
#include <cstring>
#include <cstddef>
#include <mutex>
#include <algorithm>
#include <cstdio>
#include <span>

#include "backend/emu.h"
#include "backend/rom.h"
#include "backend/rom_io.h"
#include "backend/file_hashing.h"
#include "backend/lcd.h"
#include "backend/mcu.h"
#include "backend/pcm.h"
#include "backend/audio.h"

// Custom LCD backend implementation to hook into Wadnexus visual panel updates
class WadnexusLCDBackend : public LCD_Backend {
public:
    bool Start(const lcd_t& lcd) override {
        (void)lcd;
        std::lock_guard<std::mutex> lock(m_mutex);
        m_active = true;
        return true;
    }

    void Stop() override {
        std::lock_guard<std::mutex> lock(m_mutex);
        m_active = false;
    }

    void Render() override {
        // Triggered when the emulator updates the LCD frame.
        // Pixel data is directly accessed from lcd_t::buffer.
    }

    bool IsActive() const { return m_active; }

private:
    bool m_active = false;
    std::mutex m_mutex;
};

// Global emulator context and state management
static std::unique_ptr<Emulator> g_emulator = nullptr;
static RomsetInfo g_romset_info;
static WadnexusLCDBackend g_lcd_backend;

// Audio ring buffer for Web Audio API consumption in TypeScript
static std::vector<float> g_audio_buffer;
static std::mutex g_audio_mutex;
constexpr size_t AUDIO_BUFFER_MAX_SAMPLES = 16384;

// 1st-order DC-blocker state to remove MK1 hardware DC offset (0x1000000)
static float g_dc_x1_l = 0.0f, g_dc_y1_l = 0.0f;
static float g_dc_x1_r = 0.0f, g_dc_y1_r = 0.0f;

static void ResetDCBlocker() {
    g_dc_x1_l = g_dc_y1_l = 0.0f;
    g_dc_x1_r = g_dc_y1_r = 0.0f;
}

// Match official renderer R_RunReset: let H8/532 firmware complete cold boot & DSP init
static void RunColdBootSequence(Emulator& emu, EMU_SystemReset reset) {
    emu.PostSystemReset(reset);
    for (size_t i = 0; i < 24'000'000; ++i) {
        emu.Step();
    }
}

// Audio callback invoked by the MCU core to push rendered PCM samples
static void SC55AudioCallback(void* userdata, const AudioFrame<int32_t>& frame) {
    (void)userdata;
    std::lock_guard<std::mutex> lock(g_audio_mutex);

    AudioFrame<float> norm{};
    Normalize(frame, norm);

    // Remove MK1 DC offset without attenuating audible bass (~15 Hz cutoff at 32 kHz)
    const float left = norm.left - g_dc_x1_l + 0.997f * g_dc_y1_l;
    g_dc_x1_l = norm.left;
    g_dc_y1_l = left;

    const float right = norm.right - g_dc_x1_r + 0.997f * g_dc_y1_r;
    g_dc_x1_r = norm.right;
    g_dc_y1_r = right;

    if (g_audio_buffer.size() < AUDIO_BUFFER_MAX_SAMPLES * 2) {
        g_audio_buffer.push_back(left);
        g_audio_buffer.push_back(right);
    }
}

extern "C" {

EMSCRIPTEN_KEEPALIVE
bool sc55_init_emulator() {
    try {
        if (g_emulator) {
            g_emulator->StopLCD();
            g_emulator.reset();
        }

        g_emulator = std::make_unique<Emulator>();

        EMU_Options options;
        options.lcd_backend = &g_lcd_backend;

        if (!g_emulator->Init(options)) {
            return false;
        }

        return true;
    } catch (...) {
        return false;
    }
}

EMSCRIPTEN_KEEPALIVE
bool sc55_load_rom_data(int location_index, const uint8_t* data, size_t size) {
    if (!g_emulator || !data || size == 0 || size > ROM_MAX_SIZE ||
        location_index < 0 || static_cast<size_t>(location_index) >= ROMLOCATION_COUNT) {
        return false;
    }

    RomLocation loc = static_cast<RomLocation>(location_index);

    // Stage incoming binary data into g_romset_info before SHA-256 verification
    g_romset_info.rom_data[static_cast<size_t>(loc)].assign(data, data + size);
    return true;
}

EMSCRIPTEN_KEEPALIVE
int sc55_identify_rom_buffer(const uint8_t* data, size_t size) {
    if (!data || size == 0 || size > ROM_MAX_SIZE) {
        return 0;
    }

    std::vector<uint8_t> buffer(data, data + size);
    SHA256_Digest digest{};
    if (!SHA256_HashBytes(buffer, digest)) {
        return 0;
    }

    static const RomsetRegistry registry = RomsetRegistry::CreateWithDefaultHashes();
    int match_mask = 0;

    for (const auto& def : registry) {
        if (def.romset != Romset::MK1 && def.romset != Romset::MK2) {
            continue;
        }

        const int family_shift = (def.romset == Romset::MK2) ? 8 : 0;

        for (RomLocation loc : def.GetValidLocations()) {
            const int loc_idx = static_cast<int>(loc);
            if (loc_idx >= 0 && loc_idx < 8 && def.GetHash(loc) == digest) {
                match_mask |= (1 << (family_shift + loc_idx));
            }
        }
    }

    return match_mask;
}

EMSCRIPTEN_KEEPALIVE
bool sc55_finalize_roms(int romset_type_val) {
    if (!g_emulator || romset_type_val < 0 ||
        static_cast<size_t>(romset_type_val) >= ROMSET_COUNT) {
        g_romset_info.PurgeRomData();
        return false;
    }

    Romset romset = static_cast<Romset>(romset_type_val);

    // 1. Compute SHA-256 digests for all staged ROM binaries and index them
    HashedFileRegistry hashed_files;
    for (size_t i = 0; i < ROMLOCATION_COUNT; ++i) {
        if (g_romset_info.rom_data[i].empty()) {
            continue;
        }

        SHA256_Digest digest{};
        if (!SHA256_HashBytes(g_romset_info.rom_data[i], digest)) {
            g_romset_info.PurgeRomData();
            return false;
        }

        hashed_files.AddFile(digest, HashedFile{
            .path = {},
            .data = std::move(g_romset_info.rom_data[i]),
        });
    }

    // Clear staging buffers before populating verified ROM locations
    g_romset_info.PurgeRomData();

    // 2. Match staged SHA-256 hashes against all official revisions of the requested ROM family
    static const RomsetRegistry registry = RomsetRegistry::CreateWithDefaultHashes();
    StringVector candidate_names;
    registry.GetNamesForFamily(romset, candidate_names);

    bool hash_verified = false;
    for (const auto& candidate_name : candidate_names) {
        if (GetRomsetInfo(registry, candidate_name, hashed_files, ROMLOCATION_ALL, g_romset_info)) {
            hash_verified = true;
            break;
        }
        // GetRomsetInfo may partially populate g_romset_info on an incomplete revision match
        g_romset_info.PurgeRomData();
    }

    hashed_files.Purge();

    if (!hash_verified) {
        g_romset_info.PurgeRomData();
        return false;
    }

    // 3. Validate that the romset contains all required binary parts
    RomCompletionStatusSet completion{};
    if (!IsCompleteRomset(g_romset_info, romset, &completion)) {
        g_romset_info.PurgeRomData();
        return false;
    }

    // 4. Unscramble WaveROMs (address/data line descrambling) before loading into PCM memory
    RomLoadStatusSet load_status{};
    if (!LoadRomset(g_romset_info, &load_status)) {
        g_romset_info.PurgeRomData();
        return false;
    }

    // 5. Recreate Emulator instance to guarantee a clean H8/532 decoder2 instruction cache
    // when switching between v1.21 (MK1) and mkII (MK2)
    g_emulator->StopLCD();
    g_emulator = std::make_unique<Emulator>();
    EMU_Options options;
    options.lcd_backend = &g_lcd_backend;
    if (!g_emulator->Init(options)) {
        g_romset_info.PurgeRomData();
        return false;
    }

    RomLocationSet loaded_locations{};
    if (!g_emulator->LoadRoms(romset, g_romset_info, &loaded_locations)) {
        g_romset_info.PurgeRomData();
        return false;
    }

    // Free temporary ROM buffers so stale files (e.g. WAVEROM3) cannot leak into future loads
    g_romset_info.PurgeRomData();

    g_emulator->Reset();
    // Run at native hardware DAC rate (32000 Hz for MK1, 33075 Hz for MK2) without 2x oversampling
    g_emulator->GetPCM().enable_oversampling = false;
    g_emulator->StartLCD();

    // Complete full 24M-cycle GS Reset on cold boot before attaching audio callback
    RunColdBootSequence(*g_emulator, EMU_SystemReset::GS_RESET);

    {
        std::lock_guard<std::mutex> lock(g_audio_mutex);
        g_audio_buffer.clear();
    }
    ResetDCBlocker();

    // Register the audio sample generation callback after firmware boot finishes
    g_emulator->SetSampleCallback(SC55AudioCallback, nullptr);
    return true;
}

EMSCRIPTEN_KEEPALIVE
void sc55_send_midi_bytes(const uint8_t* data, size_t size) {
    if (!g_emulator || !data || size == 0) return;
    g_emulator->PostMIDI(std::span<const uint8_t>(data, size));
}

EMSCRIPTEN_KEEPALIVE
void sc55_send_midi_byte(uint8_t byte) {
    if (!g_emulator) return;
    g_emulator->PostMIDI(byte);
}

EMSCRIPTEN_KEEPALIVE
void sc55_system_reset(int reset_type) {
    if (!g_emulator) return;

    g_emulator->SetSampleCallback(MCU_DefaultSampleCallback, nullptr);
    g_emulator->PostSystemReset(static_cast<EMU_SystemReset>(reset_type));

    // ~0.6s of emulated SC-55 time (~15ms real time) so already-booted firmware processes GS/GM Reset
    for (size_t i = 0; i < 1'000'000; ++i) {
        g_emulator->Step();
    }

    {
        std::lock_guard<std::mutex> lock(g_audio_mutex);
        g_audio_buffer.clear();
    }
    ResetDCBlocker();
    g_emulator->SetSampleCallback(SC55AudioCallback, nullptr);
}

EMSCRIPTEN_KEEPALIVE
int sc55_render_samples(float* output_ptr, int stereo_frames) {
    if (!g_emulator || !output_ptr || stereo_frames <= 0) {
        return 0;
    }

    const size_t required_floats = static_cast<size_t>(stereo_frames) * 2;
    const int max_steps = stereo_frames * 1200;
    int steps = 0;

    // Step the emulator clock until the exact number of requested audio frames is rendered
    while (steps < max_steps) {
        {
            std::lock_guard<std::mutex> lock(g_audio_mutex);
            if (g_audio_buffer.size() >= required_floats) {
                break;
            }
        }

        for (int i = 0; i < 64 && steps < max_steps; ++i, ++steps) {
            g_emulator->Step();
        }
    }

    std::lock_guard<std::mutex> lock(g_audio_mutex);
    const size_t available = std::min(required_floats, g_audio_buffer.size());
    if (available > 0) {
        std::memcpy(output_ptr, g_audio_buffer.data(), available * sizeof(float));
        g_audio_buffer.erase(
            g_audio_buffer.begin(),
            g_audio_buffer.begin() + static_cast<std::ptrdiff_t>(available)
        );
    }

    return static_cast<int>(available / 2);
}

EMSCRIPTEN_KEEPALIVE
const uint32_t* sc55_get_lcd_pixel_buffer() {
    if (!g_emulator) return nullptr;
    LCD_Render(g_emulator->GetLCD());
    // Direct pointer to the LCD render frame buffer
    return &g_emulator->GetLCD().buffer[0][0];
}

EMSCRIPTEN_KEEPALIVE
int sc55_get_lcd_data(uint8_t* out_data, size_t max_len) {
    if (!g_emulator || !out_data || max_len == 0) return 0;

    auto& lcd = g_emulator->GetLCD();
    if (!lcd.enable) return 0;

    std::scoped_lock lock(lcd.mutex);
    const size_t copy_len = std::min(max_len, sizeof(lcd.LCD_Data));
    std::memcpy(out_data, lcd.LCD_Data, copy_len);
    return static_cast<int>(copy_len);
}

EMSCRIPTEN_KEEPALIVE
void sc55_press_button(int button_id) {
    if (!g_emulator || button_id < 0 || button_id >= 32) return;
    // Update MCU button state bitmask
    auto& mcu = g_emulator->GetMCU();
    mcu.button_pressed |= (1U << button_id);
}

EMSCRIPTEN_KEEPALIVE
void sc55_release_button(int button_id) {
    if (!g_emulator || button_id < 0 || button_id >= 32) return;
    auto& mcu = g_emulator->GetMCU();
    mcu.button_pressed &= ~(1U << button_id);
}

EMSCRIPTEN_KEEPALIVE
void sc55_destroy() {
    if (g_emulator) {
        g_emulator->StopLCD();
        g_emulator.reset();
    }
    {
        std::lock_guard<std::mutex> lock(g_audio_mutex);
        g_audio_buffer.clear();
    }
    ResetDCBlocker();
    g_romset_info.PurgeRomData();
}

} // extern "C"