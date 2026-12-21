#include "mt32/c_interface/c_interface.h"
#include <emscripten/emscripten.h>
#include <vector>
#include <cstdint>
#include <cstring>

static mt32emu_context context = nullptr;
static std::vector<int16_t> pcm_buffer;

extern "C" {

EMSCRIPTEN_KEEPALIVE
int mt32_identify_rom_buffer(const uint8_t* data, size_t len) {
    if (!data || len == 0) return 0;

    // Accept only complete standalone ROM images (64 KB / 128 KB Control, 512 KB / 1 MB PCM).
    // Partial MAME split chips (32 KB / 256 KB) cannot be loaded individually via add_rom_data.
    if (len != 65536 && len != 131072 && len != 524288 && len != 1048576) {
        return 0;
    }

    mt32emu_rom_info info;
    std::memset(&info, 0, sizeof(info));

    mt32emu_return_code rc = mt32emu_identify_rom_data(&info, data, len, nullptr);
    if (rc != MT32EMU_RC_OK) {
        return 0;
    }

    if (info.pcm_rom_id != nullptr) {
        if (std::strcmp(info.pcm_rom_id, "pcm_cm32l") == 0) return 400; // CM32L_PCM.ROM
        if (std::strcmp(info.pcm_rom_id, "pcm_mt32") == 0) return 200;  // MT32_PCM.ROM
        return 0;
    }

    if (info.control_rom_id != nullptr) {
        const char* id = info.control_rom_id;

        // CM-32L / LAPC-I Control ROM family -> slot 3 (CM32L_CONTROL.ROM)
        if (std::strncmp(id, "ctrl_cm32l", 10) == 0 || std::strncmp(id, "ctrl_lapc", 9) == 0) {
            if (std::strcmp(id, "ctrl_cm32l_1_02") == 0) return 310;
            if (std::strcmp(id, "ctrl_cm32l_1_00") == 0) return 309;
            if (std::strcmp(id, "ctrl_cm32ln_1_00") == 0) return 301;
            return 305;
        }

        // MT-32 Control ROM family -> slot 1 (MT32_CONTROL.ROM)
        if (std::strncmp(id, "ctrl_mt32", 9) == 0) {
            if (std::strcmp(id, "ctrl_mt32_1_07") == 0) return 110;
            if (std::strcmp(id, "ctrl_mt32_1_06") == 0) return 109;
            if (std::strcmp(id, "ctrl_mt32_1_05") == 0) return 108;
            if (std::strcmp(id, "ctrl_mt32_1_04") == 0) return 107;
            if (std::strcmp(id, "ctrl_mt32_2_07") == 0) return 106;
            if (std::strcmp(id, "ctrl_mt32_2_06") == 0) return 105;
            if (std::strcmp(id, "ctrl_mt32_2_04") == 0) return 104;
            if (std::strcmp(id, "ctrl_mt32_bluer") == 0) return 101;
            return 102;
        }
    }

    return 0;
}

EMSCRIPTEN_KEEPALIVE
int mt32_init(uint32_t sample_rate) {
    if (context) {
        mt32emu_free_context(context);
        context = nullptr;
    }
    mt32emu_report_handler_i report_handler = {};
    context = mt32emu_create_context(report_handler, nullptr);
    if (!context) return 0;
    return 1;
}

EMSCRIPTEN_KEEPALIVE
int mt32_load_roms(const uint8_t* ctrl, size_t ctrl_len, const uint8_t* pcm, size_t pcm_len) {
    if (!context) return 0;
    mt32emu_add_rom_data(context, ctrl, ctrl_len, nullptr);
    mt32emu_add_rom_data(context, pcm, pcm_len, nullptr);
    return mt32emu_open_synth(context) == 0;
}

EMSCRIPTEN_KEEPALIVE
void mt32_send_midi(uint32_t msg) {
    if (context) {
        mt32emu_play_msg(context, msg);
    }
}

EMSCRIPTEN_KEEPALIVE
void mt32_send_sysex(const uint8_t* data, uint32_t len) {
    if (context) {
        mt32emu_play_sysex(context, data, len);
    }
}

EMSCRIPTEN_KEEPALIVE
void mt32_render_audio(float* out_l, float* out_r, int frames) {
    if (!context) return;
    pcm_buffer.resize(frames * 2);
    mt32emu_render_bit16s(context, reinterpret_cast<mt32emu_bit16s*>(pcm_buffer.data()), frames);
    
    for (int i = 0; i < frames; ++i) {
        out_l[i] = pcm_buffer[i * 2] / 32768.0f;
        out_r[i] = pcm_buffer[i * 2 + 1] / 32768.0f;
    }
}

EMSCRIPTEN_KEEPALIVE
void mt32_free() {
    if (context) {
        mt32emu_free_context(context);
        context = nullptr;
    }
}

}