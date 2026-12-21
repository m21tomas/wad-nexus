#include <algorithm>
#include <cstdio>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <memory>
#include <string>
#include <vector>
#include <cmath>
#include <map>

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#define WASM_EXPORT extern "C" EMSCRIPTEN_KEEPALIVE
#else
#define WASM_EXPORT extern "C"
#endif

#include "Synth.h"
#include "Awe32Driver.h"
#include "Emu8000Regs.h"
#include "Emu8000Effects.h"
#include "SoundFontExport.h"
#include "XmiFile.h"

namespace
{
    struct BankSpec
    {
        std::string path;
        int samplesInRom = 0;
        int midiBank     = -1;
    };

    std::unique_ptr<Synth> g_synth;
    std::vector<int16_t>   g_pcm16Buffer;
    std::vector<int16_t>   g_nativeCarry;
    std::vector<float>     g_float32Buffer;
    std::vector<uint8_t>   g_smfBuffer;
    std::vector<uint8_t>   g_exportedSf2Buffer;
    std::string            g_lastError;

    // Saved startup parameters for clean restoration from MEMFS
    uint32_t               g_outputSampleRate = 44100;
    int                    g_driverVariant    = 0;
    int                    g_ramKb            = 8192;
    std::string            g_romPath;
    std::vector<BankSpec>  g_banks;

    bool                   g_poweredOn        = false;
    int                    g_reverbPreset     = 4;
    int                    g_chorusPreset     = 2;
    int                    g_eqBass           = 7;
    int                    g_eqTreble         = 7;
    int                    g_masterVolume     = 127;
    uint16_t               g_channelMask      = 0xFFFF;
    double                 g_resamplePos      = 0.0;

    // Appends a 16-bit unsigned integer in big-endian byte order (used for SMF headers).
    void WriteBE16(std::vector<uint8_t>& out, uint16_t v)
    {
        out.push_back(static_cast<uint8_t>((v >> 8) & 0xFF));
        out.push_back(static_cast<uint8_t>(v & 0xFF));
    }

    // Appends a 32-bit unsigned integer in big-endian byte order (used for SMF chunk sizes).
    void WriteBE32(std::vector<uint8_t>& out, uint32_t v)
    {
        out.push_back(static_cast<uint8_t>((v >> 24) & 0xFF));
        out.push_back(static_cast<uint8_t>((v >> 16) & 0xFF));
        out.push_back(static_cast<uint8_t>((v >> 8) & 0xFF));
        out.push_back(static_cast<uint8_t>(v & 0xFF));
    }

    // Encodes a 32-bit delta-time tick value as a standard MIDI Variable-Length Quantity (VLQ).
    void WriteVLQ(std::vector<uint8_t>& out, uint32_t v)
    {
        uint8_t buf[5];
        int count = 0;
        buf[count++] = static_cast<uint8_t>(v & 0x7F);
        while ((v >>= 7) > 0)
        {
            buf[count++] = static_cast<uint8_t>((v & 0x7F) | 0x80);
        }
        for (int i = count - 1; i >= 0; --i)
        {
            out.push_back(buf[i]);
        }
    }

    // Copies user DRAM sample words into the 86Box snd_emu8k onboard RAM buffer,
    // clamped to the configured SIMM DRAM capacity.
    void SyncDramTo86Box()
    {
        if (!g_synth) return;
        if (g_synth->Core().ChipVariant() == Emu8000Core::Chip::Box86)
        {
            if (int16_t* ram = g_synth->Core().ChipRam())
            {
                const size_t n = std::min(g_synth->Core().DramSize(),
                                          g_synth->Core().ChipRamWords());
                if (n > 0)
                {
                    std::memcpy(ram, g_synth->Core().DramData(), n * sizeof(int16_t));
                }
            }
        }
    }

    // Writes the 28 hardware initialization register values (INIT1..INIT4) for the
    // selected EMU8000 reverb preset (0..7).
    void ApplyReverbToChip(int preset)
    {
        if (!g_synth || !g_poweredOn) return;
        preset = std::clamp(preset, 0, 7);
        auto& core = g_synth->Core();

        for (int i = 0; i < 28; ++i)
        {
            const int initNum = Emu8000Fx::kReverbSlots[i].init;
            const int slot    = Emu8000Fx::kReverbSlots[i].slot;
            Emu8000::Reg reg  = Emu8000::Reg::INIT1;
            if (initNum == 2)      reg = Emu8000::Reg::INIT2;
            else if (initNum == 3) reg = Emu8000::Reg::INIT3;
            else if (initNum == 4) reg = Emu8000::Reg::INIT4;

            core.Write(reg, slot, Emu8000Fx::kReverbParm[preset][i]);
        }
    }

    // Writes the feedback, delay, depth, and LFO frequency registers (INIT3, INIT4,
    // HWCF4, HWCF5) for the selected EMU8000 chorus preset (0..7).
    void ApplyChorusToChip(int preset)
    {
        if (!g_synth || !g_poweredOn) return;
        preset = std::clamp(preset, 0, 7);
        auto& core = g_synth->Core();

        const auto& cp = Emu8000Fx::kChorusPresets[preset];
        core.Write(Emu8000::Reg::INIT3, 0x09, cp.feedback);
        core.Write(Emu8000::Reg::INIT3, 0x0C, cp.delaySamples);
        core.Write(Emu8000::Reg::INIT4, 0x03, cp.depth);
        core.Write(Emu8000::Reg::HWCF, Emu8000::Hwcf::kHWCF4, 0u);
        core.Write(Emu8000::Reg::HWCF, Emu8000::Hwcf::kHWCF5, cp.lfoFreq);
    }

    // Writes the 2 bass (INIT4) and 8 treble (INIT3, INIT4) hardware filter coefficients
    // for the selected EQ levels (0..11, where 5 is 0 dB flat and 7 is Creative's default).
    void ApplyEqualizerToChip(int bass, int treble)
    {
        if (!g_synth || !g_poweredOn) return;
        bass   = std::clamp(bass, 0, 11);
        treble = std::clamp(treble, 0, 11);
        auto& core = g_synth->Core();

        core.Write(Emu8000::Reg::INIT4, 0x01, Emu8000Fx::kEqBassParm[bass][0]);
        core.Write(Emu8000::Reg::INIT4, 0x11, Emu8000Fx::kEqBassParm[bass][1]);

        core.Write(Emu8000::Reg::INIT3, 0x11, Emu8000Fx::kEqTrebleParm[treble][0]);
        core.Write(Emu8000::Reg::INIT3, 0x13, Emu8000Fx::kEqTrebleParm[treble][1]);
        core.Write(Emu8000::Reg::INIT3, 0x1B, Emu8000Fx::kEqTrebleParm[treble][2]);
        core.Write(Emu8000::Reg::INIT4, 0x07, Emu8000Fx::kEqTrebleParm[treble][3]);
        core.Write(Emu8000::Reg::INIT4, 0x0B, Emu8000Fx::kEqTrebleParm[treble][4]);
        core.Write(Emu8000::Reg::INIT4, 0x0D, Emu8000Fx::kEqTrebleParm[treble][5]);
        core.Write(Emu8000::Reg::INIT4, 0x17, Emu8000Fx::kEqTrebleParm[treble][6]);
        core.Write(Emu8000::Reg::INIT4, 0x19, Emu8000Fx::kEqTrebleParm[treble][7]);
    }

    // Instantiates a fresh Synth core running at the native 44,100 Hz EMU8000 rate
    // and configures its onboard SIMM RAM size and emulated driver family.
    bool BuildSynthInstance()
    {
        g_poweredOn   = false;
        g_resamplePos = 0.0;
        g_nativeCarry.clear();

        // Always 44100 Hz so Emu8000Core::RenderBlock uses the cycle-accurate Box86 chip
        g_synth = std::make_unique<Synth>(Emu8000Core::kNativeSampleRate);

        Awe32::Driver drv = Awe32::Driver::Win95;
        if (g_driverVariant == 1)      drv = Awe32::Driver::Dos;
        else if (g_driverVariant == 2) drv = Awe32::Driver::Sdk;

        g_synth->Core().SetChipRamKb(g_ramKb > 0 ? g_ramKb : 8192);
        g_synth->Core().SetDriver(drv);
        return true;
    }

    // Loads the 1 MB wave ROM dump into the Synth and activates the 86Box snd_emu8k chip core.
    bool LoadRomInternal(const std::string& path)
    {
        if (!g_synth)
        {
            g_lastError = "Synth not initialized";
            return false;
        }

        std::string err;
        if (!g_synth->LoadWaveRom(path, err))
        {
            g_lastError = err;
            return false;
        }

#ifdef AWE32EMU_WITH_86BOX
        const Awe32::Driver currentDrv = g_synth->Core().DriverVariant();
        if (!g_synth->Core().UseBox86Chip(path, err))
        {
            g_lastError = err;
            return false;
        }
        g_synth->Core().SetDriver(currentDrv);
#endif
        return true;
    }

    // Loads a single SoundFont (.SBK / .SF2) or DOS driver (SBAWE32.MDI) into the Synth,
    // applying driver-specific SF1 pre-emphasis and optional MIDI bank remapping, then syncs DRAM.
    bool LoadBankInternal(const std::string& path, int samplesInRom, int midiBank)
    {
        if (!g_synth)
        {
            g_lastError = "Synth not initialized";
            return false;
        }

        std::string err;
        if (!g_synth->LoadBank(path, err, samplesInRom != 0, midiBank))
        {
            g_lastError = err;
            return false;
        }

        SyncDramTo86Box();
        return true;
    }

    // Completes hardware initialization via PowerOnInit() and restores saved reverb, chorus,
    // equalizer, master volume, and channel mask settings.
    void PowerOnInternal()
    {
        if (!g_synth) return;
        SyncDramTo86Box();
        g_synth->Core().PowerOnInit();
        g_poweredOn = true;

        ApplyReverbToChip(g_reverbPreset);
        ApplyChorusToChip(g_chorusPreset);
        ApplyEqualizerToChip(g_eqBass, g_eqTreble);
        g_synth->SetMasterVolume(g_masterVolume);
        g_synth->SetChannelMask(g_channelMask);
    }

    // Rebuilds the Synth instance, wave ROM, and ordered bank chain from saved MEMFS paths
    // without requiring re-transfers from JavaScript.
    bool RebuildFromSavedState(bool powerOnAfter)
    {
        g_synth.reset();
        if (!BuildSynthInstance()) return false;

        if (!g_romPath.empty())
        {
            if (!LoadRomInternal(g_romPath)) return false;
        }

        for (const auto& b : g_banks)
        {
            if (!LoadBankInternal(b.path, b.samplesInRom, b.midiBank))
            {
                return false;
            }
        }

        if (powerOnAfter && !g_romPath.empty() && !g_banks.empty())
        {
            PowerOnInternal();
        }
        return true;
    }
}

// Returns a pointer to the last human-readable error message recorded by the WASM bridge.
WASM_EXPORT const char* awe32_get_last_error()
{
    return g_lastError.c_str();
}

// Step 1: Initializes the bridge state, creates a new Synth instance, and configures
// the output sample rate, driver family (0 = Win95, 1 = DOS, 2 = SDK), and SIMM RAM in KB.
WASM_EXPORT int awe32_init(uint32_t sampleRate, int driverVariant, int ramKb)
{
    g_lastError.clear();
    g_outputSampleRate = (sampleRate > 0) ? sampleRate : Emu8000Core::kNativeSampleRate;
    g_driverVariant    = driverVariant;
    g_ramKb            = (ramKb > 0) ? ramKb : 8192;
    g_reverbPreset     = 4;
    g_chorusPreset     = 2;
    g_eqBass           = 7;
    g_eqTreble         = 7;
    g_masterVolume     = 127;
    g_channelMask      = 0xFFFF;
    g_romPath.clear();
    g_banks.clear();

    return BuildSynthInstance() ? 1 : 0;
}

// Step 2: Loads the 1 MB EMU8000 wave ROM (awe32.raw) from MEMFS and enables the 86Box chip core.
WASM_EXPORT int awe32_load_rom(const char* romPath)
{
    g_romPath = romPath ? romPath : "";
    return LoadRomInternal(g_romPath) ? 1 : 0;
}

// Removes all currently loaded SoundFont banks from the chain and resets user DRAM to a clean state.
WASM_EXPORT int awe32_clear_banks()
{
    g_banks.clear();
    return RebuildFromSavedState(false) ? 1 : 0;
}

// Step 3a: Replaces the active bank chain with a single base SoundFont bank (.SBK, .SF2, or
// SBAWE32.MDI) from MEMFS.
//   samplesInRom: 1 = bank describes Wave ROM only (e.g. 1MGM.SF2 / SYNTHGM.SBK), 0 = load samples to DRAM.
//   midiBank:    -1 = preserve original bank numbers (OVR), 0..127 = remap Bank 0 presets to slot @N.
WASM_EXPORT int awe32_load_bank(const char* bankPath, int samplesInRom, int midiBank)
{
    const std::string path = bankPath ? bankPath : "";
    if (path.empty())
    {
        g_lastError = "Empty bank path";
        return 0;
    }

    // Rebuild cleanly if replacing an already-loaded bank so old DRAM samples are freed
    if (g_synth && g_synth->BankCount() > 0 && !g_romPath.empty())
    {
        g_synth.reset();
        if (!BuildSynthInstance()) return 0;
        if (!LoadRomInternal(g_romPath)) return 0;
    }

    g_banks.clear();
    g_banks.push_back({ path, samplesInRom, midiBank });
    return LoadBankInternal(path, samplesInRom, midiBank) ? 1 : 0;
}

// Step 3b: Appends an additional SoundFont bank to the end of the active chain. Later banks
// override earlier ones on matching bank/program numbers (midiBank = -1 for Bank 0 OVR,
// or 1..127 to assign the bank to MIDI CC 0 slot @N).
WASM_EXPORT int awe32_add_bank(const char* bankPath, int samplesInRom, int midiBank)
{
    const std::string path = bankPath ? bankPath : "";
    if (path.empty())
    {
        g_lastError = "Empty bank path";
        return 0;
    }

    if (!LoadBankInternal(path, samplesInRom, midiBank))
    {
        return 0;
    }

    g_banks.push_back({ path, samplesInRom, midiBank });
    return 1;
}

// Switches the emulated driver family (0 = Win95 SBAWE.VXD, 1 = DOS SBAWE32.MDI, 2 = DOS SDK)
// and rebuilds DRAM pre-emphasis filters and memory reserves from MEMFS.
WASM_EXPORT int awe32_set_driver(int driverVariant)
{
    g_driverVariant = std::clamp(driverVariant, 0, 2);
    return RebuildFromSavedState(g_poweredOn) ? 1 : 0;
}

// Updates the onboard SIMM DRAM capacity in KB (e.g. 512, 2048, 8192, 28672) and rebuilds
// the chip state from MEMFS.
WASM_EXPORT int awe32_set_ram_kb(int ramKb)
{
    g_ramKb = (ramKb > 0) ? ramKb : 8192;
    return RebuildFromSavedState(g_poweredOn) ? 1 : 0;
}

// Returns the number of user DRAM bytes currently occupied by loaded SoundFont samples
// (excluding the 72-word idle fallback sine table).
WASM_EXPORT uint32_t awe32_get_dram_used_bytes()
{
    if (!g_synth) return 0;
    const size_t dramWords = g_synth->Core().DramSize();
    // 72 words (kDefaultWaveLen + 8) is the idle fallback sine wave when no DRAM samples are loaded.
    if (dramWords <= 72) return 0;
    return static_cast<uint32_t>(dramWords * sizeof(int16_t));
}

// Returns the total configured onboard SIMM DRAM capacity in bytes.
WASM_EXPORT uint32_t awe32_get_dram_total_bytes()
{
    return static_cast<uint32_t>(std::max(0, g_ramKb)) * 1024u;
}

// Step 4: Completes the EMU8000 hardware initialization and applies active effect settings.
WASM_EXPORT void awe32_power_on()
{
    PowerOnInternal();
}

// Performs a full device and voice-table reset from MEMFS between tracks or upon pressing Stop.
WASM_EXPORT int awe32_reset()
{
    if (g_romPath.empty() || g_banks.empty())
    {
        return 0;
    }
    return RebuildFromSavedState(true) ? 1 : 0;
}

// Merges the 1 MB wave ROM (when bakeRom != 0) and the entire active bank chain in load order
// into a standalone SoundFont 2.0 (.sf2) byte buffer, converting SF1 generator units and
// optionally embedding AWE32 modulator curves (awe32Modulators != 0).
namespace Sf2Fix
{
    using namespace SoundFont;

    struct Buf
    {
        std::vector<uint8_t> d;

        void u8(uint8_t v)      { d.push_back(v); }
        void u16(uint16_t v)    { d.push_back(uint8_t(v)); d.push_back(uint8_t(v >> 8)); }
        void u32(uint32_t v)    { for (int i = 0; i < 4; ++i) d.push_back(uint8_t(v >> (8 * i))); }
        void tag(const char* t) { d.insert(d.end(), t, t + 4); }
        void raw(const void* p, size_t n)
        {
            const uint8_t* b = static_cast<const uint8_t*>(p);
            d.insert(d.end(), b, b + n);
        }
        void name20(const std::string& s)
        {
            char t[20] = {0};
            std::memcpy(t, s.c_str(), std::min<size_t>(s.size(), 19));
            raw(t, 20);
        }
        size_t size() const { return d.size(); }
    };

    void PutChunk(Buf& out, const char* tag, const Buf& body)
    {
        out.tag(tag);
        out.u32(static_cast<uint32_t>(body.size()));
        out.raw(body.d.data(), body.d.size());
        if (body.size() & 1) out.u8(0);
    }

    int8_t ClampS8(int v) { return static_cast<int8_t>(std::clamp(v, -128, 127)); }

    int16_t MsToTimecents(double ms)
    {
        if (ms <= 0.0) return -12000;
        const double sec = ms / 1000.0;
        return static_cast<int16_t>(std::clamp(
            std::lround(1200.0 * std::log2(sec)), -12000L, 8000L));
    }

    int16_t Sf1CutoffToAbsCents(int v)
    {
        const int reg = std::clamp(v * 2, 0, 255);
        return static_cast<int16_t>(std::lround(
            Emu8000::kCutoffBaseCents + reg * Emu8000::kCutoffCentsStep));
    }

    int16_t Sf1QToCentibels(int v)
    {
        const int q = std::clamp(v >> 3, 0, Emu8000::kCccaQMax);
        return static_cast<int16_t>(std::lround(
            q * Emu8000::kResonanceMaxDb * 10.0 / Emu8000::kCccaQMax));
    }

    int16_t Sf1AttenToCentibels(int v)
    {
        const int units = std::clamp(127 - v, 0, 255);
        return static_cast<int16_t>(std::lround(units * Emu8000::kAttenDbPerStep * 10.0));
    }

    int16_t Sf1SustainToCentibels(int v)
    {
        const int reg   = std::clamp(v * 4 / 3, 0, 0x7F);
        const int steps = 0x7F - reg;
        return static_cast<int16_t>(std::lround(steps * Emu8000::kSustainDbPerStep * 10.0));
    }

    int16_t Sf1LfoFreqToTimecents(int v)
    {
        const int reg = (v * 2) & 0xFF;
        const double hz = std::max(0.05, reg * Emu8000::kLfoHzPerStep);
        return static_cast<int16_t>(std::clamp(
            std::lround(1200.0 * std::log2(hz / 8.176)), -12000L, 12000L));
    }

    bool IsTimeGen(int op)
    {
        switch (op)
        {
        case Gen::DelayModLFO: case Gen::DelayVibLFO:
        case Gen::DelayModEnv: case Gen::AttackModEnv: case Gen::HoldModEnv:
        case Gen::DecayModEnv: case Gen::ReleaseModEnv:
        case Gen::DelayVolEnv: case Gen::AttackVolEnv: case Gen::HoldVolEnv:
        case Gen::DecayVolEnv: case Gen::ReleaseVolEnv:
            return true;
        default:
            return false;
        }
    }

    bool HasAnyGen(const GenSet& g)
    {
        for (int op = 0; op < Gen::Count; ++op)
        {
            if (op == Gen::KeyRange || op == Gen::VelRange) continue;
            if (op == Gen::Instrument || op == Gen::SampleID) continue;
            if (g.Has(op)) return true;
        }
        return false;
    }

    bool ConvertGenFixed(int op, int16_t v, Version ver, int16_t& out)
    {
        if (ver == Version::Sf2)
        {
            out = v;
            return true;
        }

        const double kPitchCentsPerStep   = 1200.0 * Emu8000::kPefePitchOctaves / 127.0;
        const double kPefeFcCentsPerStep  = 1200.0 * Emu8000::kPefeFilterOctaves / 127.0;
        const double kFmmodFcCentsPerStep = 1200.0 * Emu8000::kFmmodFilterOctaves / 127.0;
        const double kTremCbPerStep       = Emu8000::kTremoloMaxDb * 10.0 / 127.0;

        switch (op)
        {
        case Gen::InitialFilterFc:
            out = Sf1CutoffToAbsCents(v);
            return true;
        case Gen::InitialFilterQ:
            out = Sf1QToCentibels(v);
            return true;
        case Gen::InitialAttenuation:
            out = Sf1AttenToCentibels(v);
            return true;
        case Gen::SustainVolEnv:
        case Gen::SustainModEnv:
            out = Sf1SustainToCentibels(v);
            return true;
        case Gen::ScaleTuning:
            out = (v == 1) ? 50 : 100;
            return true;
        case Gen::Pan:
            out = static_cast<int16_t>(std::lround((v - 64) * 1000.0 / 127.0));
            return true;
        case Gen::ReverbEffectsSend:
        case Gen::ChorusEffectsSend:
            out = static_cast<int16_t>(std::clamp(
                std::lround(std::clamp<int>(v, 0, 255) * 1000.0 / 255.0), 0L, 1000L));
            return true;
        case Gen::ModLfoToPitch:
        case Gen::VibLfoToPitch:
        case Gen::ModEnvToPitch:
            out = static_cast<int16_t>(std::lround(v * kPitchCentsPerStep));
            return true;
        case Gen::ModEnvToFilterFc:
            out = static_cast<int16_t>(std::lround(ClampS8(v * 2) * kPefeFcCentsPerStep));
            return true;
        case Gen::ModLfoToFilterFc:
            out = static_cast<int16_t>(std::lround(ClampS8(v * 2) * kFmmodFcCentsPerStep));
            return true;
        case Gen::ModLfoToVolume:
            out = static_cast<int16_t>(std::lround(ClampS8(v * 2) * kTremCbPerStep));
            return true;
        case Gen::FreqModLFO:
        case Gen::FreqVibLFO:
            out = Sf1LfoFreqToTimecents(v);
            return true;
        case Gen::Sf1RootPitchCents:
        case Gen::OverridingRootKey:
        case Gen::CoarseTune:
        case Gen::FineTune:
            return false; // handled in EmitPitchGenerators
        default:
            if (IsTimeGen(op))
            {
                out = MsToTimecents(static_cast<uint16_t>(v));
                return true;
            }
            out = v;
            return true;
        }
    }

    void EmitPitchGenerators(Buf& gens, const Bank* b, const GenSet& g)
    {
        if (b->version == Version::Sf2)
        {
            if (g.Has(Gen::CoarseTune))
            {
                gens.u16(Gen::CoarseTune);
                gens.u16(static_cast<uint16_t>(g.value[Gen::CoarseTune]));
            }
            if (g.Has(Gen::FineTune))
            {
                gens.u16(Gen::FineTune);
                gens.u16(static_cast<uint16_t>(g.value[Gen::FineTune]));
            }
            if (g.Has(Gen::OverridingRootKey))
            {
                gens.u16(Gen::OverridingRootKey);
                gens.u16(static_cast<uint16_t>(g.value[Gen::OverridingRootKey]));
            }
            return;
        }

        int coarse   = g.Get(Gen::CoarseTune, 0);
        int fine     = g.Get(Gen::FineTune, 0);
        bool hasRoot = g.Has(Gen::OverridingRootKey);
        int rootKey  = g.Get(Gen::OverridingRootKey, 60);

        if (g.Has(Gen::Sf1RootPitchCents))
        {
            const int rpc    = g.value[Gen::Sf1RootPitchCents];
            const int effRpc = rpc + (60 - rootKey) * 100;
            rootKey = std::clamp<int>(std::lround(effRpc / 100.0), 0, 127);
            fine += (rootKey * 100) - effRpc;
            hasRoot = true;
        }

        while (fine > 99)  { fine -= 100; coarse += 1; }
        while (fine < -99) { fine += 100; coarse -= 1; }

        if (coarse != 0 || g.Has(Gen::CoarseTune))
        {
            gens.u16(Gen::CoarseTune);
            gens.u16(static_cast<uint16_t>(static_cast<int16_t>(coarse)));
        }
        if (fine != 0 || g.Has(Gen::FineTune) || g.Has(Gen::Sf1RootPitchCents))
        {
            gens.u16(Gen::FineTune);
            gens.u16(static_cast<uint16_t>(static_cast<int16_t>(fine)));
        }
        if (hasRoot)
        {
            gens.u16(Gen::OverridingRootKey);
            gens.u16(static_cast<uint16_t>(static_cast<int16_t>(rootKey)));
        }
    }

    bool ExportMergedSf2Buffer(
        const std::vector<const Bank*>& banks,
        const std::vector<int16_t>& rom,
        bool bakeRom,
        bool isDosDriver,
        const std::string& bankName,
        std::vector<uint8_t>& outFile,
        std::string& error)
    {
        if (banks.empty())
        {
            error = "No banks loaded to export.";
            return false;
        }

        struct PresetRef { const Bank* bank; const Preset* preset; };
        std::map<std::pair<int, int>, PresetRef> chosen;
        for (const Bank* b : banks)
        {
            for (const Preset& p : b->presets)
            {
                chosen[{p.bank, p.program}] = PresetRef{b, &p};
            }
        }
        if (chosen.empty())
        {
            error = "The loaded banks contain no presets.";
            return false;
        }

        struct SampleRef { const Bank* bank; const Sample* smp; };
        std::vector<SampleRef> outSamples;
        std::map<std::pair<const Bank*, int>, int> sampleIndex;
        std::vector<std::pair<const Bank*, const Instrument*>> outInstr;
        std::map<std::pair<const Bank*, int>, int> instrIndex;

        for (const auto& kv : chosen)
        {
            const Bank* b = kv.second.bank;
            for (const Zone& pz : kv.second.preset->zones)
            {
                if (pz.instrument < 0 || pz.instrument >= static_cast<int>(b->instruments.size()))
                    continue;
                auto key = std::make_pair(b, pz.instrument);
                if (instrIndex.count(key)) continue;
                instrIndex[key] = static_cast<int>(outInstr.size());
                const Instrument* in = &b->instruments[pz.instrument];
                outInstr.push_back({b, in});

                for (const Zone& iz : in->zones)
                {
                    if (iz.sampleId < 0 || iz.sampleId >= static_cast<int>(b->samples.size()))
                        continue;
                    auto sk = std::make_pair(b, iz.sampleId);
                    if (sampleIndex.count(sk)) continue;
                    sampleIndex[sk] = static_cast<int>(outSamples.size());
                    outSamples.push_back({b, &b->samples[iz.sampleId]});
                }
            }
        }

        std::vector<int16_t> smpl;
        struct OutSmp { uint32_t start = 0, end = 0, loopStart = 0, loopEnd = 0; };
        std::vector<OutSmp> outPos(outSamples.size());

        for (size_t i = 0; i < outSamples.size(); ++i)
        {
            const Sample& s  = *outSamples[i].smp;
            const Bank* b    = outSamples[i].bank;
            const bool inRom = s.inRom || b->samplesInRom;

            const int16_t* src = nullptr;
            size_t avail = 0;
            if (inRom)
            {
                if (!bakeRom)
                {
                    error = "Bank refers to Wave ROM, but ROM baking is disabled.";
                    return false;
                }
                if (rom.empty())
                {
                    error = "Bank refers to Wave ROM, but no ROM is loaded.";
                    return false;
                }
                if (s.start >= rom.size()) continue;
                src   = rom.data() + s.start;
                avail = std::min<size_t>(s.end, rom.size()) - s.start;
            }
            else
            {
                if (s.start >= b->sampleData.size()) continue;
                src   = b->sampleData.data() + s.start;
                avail = std::min<size_t>(s.end, b->sampleData.size()) - s.start;
            }

            const uint32_t base = static_cast<uint32_t>(smpl.size());
            smpl.insert(smpl.end(), src, src + avail);
            outPos[i].start = base;
            outPos[i].end   = base + static_cast<uint32_t>(avail);

            const uint32_t ls = (s.loopStart >= s.start) ? (s.loopStart - s.start) : 0;
            const uint32_t le = (s.loopEnd   >= s.start) ? (s.loopEnd   - s.start) : 0;
            outPos[i].loopStart = base + std::min<uint32_t>(ls, static_cast<uint32_t>(avail));
            outPos[i].loopEnd   = base + std::min<uint32_t>(le, static_cast<uint32_t>(avail));
            smpl.insert(smpl.end(), 46, 0);
        }

        Buf phdr, pbag, pmod, pgen, inst, ibag, imod, igen, shdr;

        auto writeZoneGens = [&](Buf& gens, const Bank* b, const Zone& z,
                                 bool isPreset, bool isGlobal,
                                 bool injectSf1Defaults)
        {
            if (!isGlobal)
            {
                if (z.keyLo != 0 || z.keyHi != 127)
                {
                    gens.u16(Gen::KeyRange);
                    gens.u8(static_cast<uint8_t>(z.keyLo));
                    gens.u8(static_cast<uint8_t>(z.keyHi));
                }
                if (z.velLo != 0 || z.velHi != 127)
                {
                    gens.u16(Gen::VelRange);
                    gens.u8(static_cast<uint8_t>(z.velLo));
                    gens.u8(static_cast<uint8_t>(z.velHi));
                }
            }

            for (int op = 0; op < Gen::Count; ++op)
            {
                if (!z.gen.Has(op)) continue;
                if (op == Gen::KeyRange || op == Gen::VelRange) continue;
                if (op == Gen::Instrument || op == Gen::SampleID) continue;
                int16_t v = 0;
                if (!ConvertGenFixed(op, z.gen.value[op], b->version, v)) continue;
                gens.u16(static_cast<uint16_t>(op));
                gens.u16(static_cast<uint16_t>(v));
            }

            EmitPitchGenerators(gens, b, z.gen);

            if (injectSf1Defaults && b->version == Version::Sf1)
            {
                if (!z.gen.Has(Gen::ReverbEffectsSend))
                {
                    gens.u16(Gen::ReverbEffectsSend);
                    gens.u16(110);
                }
                if (isDosDriver && !z.gen.Has(Gen::InitialAttenuation))
                {
                    gens.u16(Gen::InitialAttenuation);
                    gens.u16(64);
                }
            }

            if (!isGlobal)
            {
                if (isPreset)
                {
                    auto it = instrIndex.find({b, z.instrument});
                    if (it != instrIndex.end())
                    {
                        gens.u16(Gen::Instrument);
                        gens.u16(static_cast<uint16_t>(it->second));
                    }
                }
                else
                {
                    auto it = sampleIndex.find({b, z.sampleId});
                    if (it != sampleIndex.end())
                    {
                        gens.u16(Gen::SampleID);
                        gens.u16(static_cast<uint16_t>(it->second));
                    }
                }
            }
        };

        // Presets (including global preset zone!)
        for (const auto& kv : chosen)
        {
            const Bank* b   = kv.second.bank;
            const Preset* p = kv.second.preset;
            phdr.name20(p->name.empty() ? "preset" : p->name);
            phdr.u16(static_cast<uint16_t>(p->program));
            phdr.u16(static_cast<uint16_t>(p->bank));
            phdr.u16(static_cast<uint16_t>(pbag.size() / 4));
            phdr.u32(0); phdr.u32(0); phdr.u32(0);

            if (HasAnyGen(p->global))
            {
                Zone gz;
                gz.gen = p->global;
                pbag.u16(static_cast<uint16_t>(pgen.size() / 4));
                pbag.u16(static_cast<uint16_t>(pmod.size() / 10));
                writeZoneGens(pgen, b, gz, true, true, false);
            }

            for (const Zone& z : p->zones)
            {
                pbag.u16(static_cast<uint16_t>(pgen.size() / 4));
                pbag.u16(static_cast<uint16_t>(pmod.size() / 10));
                writeZoneGens(pgen, b, z, true, false, false);
            }
        }
        phdr.name20("EOP");
        phdr.u16(0); phdr.u16(0);
        phdr.u16(static_cast<uint16_t>(pbag.size() / 4));
        phdr.u32(0); phdr.u32(0); phdr.u32(0);
        pbag.u16(static_cast<uint16_t>(pgen.size() / 4));
        pbag.u16(static_cast<uint16_t>(pmod.size() / 10));
        pgen.u16(0); pgen.u16(0);
        pmod.u16(0); pmod.u16(0); pmod.u16(0); pmod.u16(0); pmod.u16(0);

        // Instruments (including global instrument zone with SampleModes = 1!)
        for (const auto& pr : outInstr)
        {
            const Bank* b        = pr.first;
            const Instrument* in = pr.second;
            inst.name20(in->name.empty() ? "instr" : in->name);
            inst.u16(static_cast<uint16_t>(ibag.size() / 4));

            const bool sf1 = (b->version == Version::Sf1);
            if (HasAnyGen(in->global) || sf1)
            {
                Zone gz;
                gz.gen = in->global;
                ibag.u16(static_cast<uint16_t>(igen.size() / 4));
                ibag.u16(static_cast<uint16_t>(imod.size() / 10));
                writeZoneGens(igen, b, gz, false, true, sf1);
            }

            for (const Zone& z : in->zones)
            {
                ibag.u16(static_cast<uint16_t>(igen.size() / 4));
                ibag.u16(static_cast<uint16_t>(imod.size() / 10));
                writeZoneGens(igen, b, z, false, false, false);
            }
        }
        inst.name20("EOI");
        inst.u16(static_cast<uint16_t>(ibag.size() / 4));
        ibag.u16(static_cast<uint16_t>(igen.size() / 4));
        ibag.u16(static_cast<uint16_t>(imod.size() / 10));
        igen.u16(0); igen.u16(0);
        imod.u16(0); imod.u16(0); imod.u16(0); imod.u16(0); imod.u16(0);

        // Samples
        for (size_t i = 0; i < outSamples.size(); ++i)
        {
            const Sample& s = *outSamples[i].smp;
            const bool sf1  = (outSamples[i].bank->version == Version::Sf1);

            std::string nm = s.name.empty() ? std::string("sample") : s.name;
            if (!nm.empty() && nm[0] == '*') nm.erase(0, 1);

            shdr.name20(nm);
            shdr.u32(outPos[i].start     + (sf1 ? 1u : 0u));
            shdr.u32(outPos[i].end);
            shdr.u32(outPos[i].loopStart + (sf1 ? 2u : 0u));
            shdr.u32(outPos[i].loopEnd   + (sf1 ? 3u : 0u));
            shdr.u32(s.sampleRate ? s.sampleRate : 44100);
            shdr.u8(s.originalKey);
            shdr.u8(static_cast<uint8_t>(s.correction));
            shdr.u16(0);
            shdr.u16(1);
        }
        shdr.name20("EOS");
        shdr.u32(0); shdr.u32(0); shdr.u32(0); shdr.u32(0); shdr.u32(0);
        shdr.u8(0); shdr.u8(0); shdr.u16(0); shdr.u16(0);

        Buf info;
        info.tag("ifil"); info.u32(4); info.u16(2); info.u16(1);
        Buf isng; isng.raw("EMU8000", 8);
        PutChunk(info, "isng", isng);
        Buf inam;
        {
            std::string n = bankName.empty() ? std::string("WadNexus AWE32 Export") : bankName;
            if (n.size() & 1) n.push_back('\0');
            n.push_back('\0');
            inam.raw(n.data(), n.size());
        }
        PutChunk(info, "INAM", inam);

        Buf sdta;
        {
            Buf s;
            s.raw(smpl.data(), smpl.size() * 2);
            PutChunk(sdta, "smpl", s);
        }

        Buf pdta;
        PutChunk(pdta, "phdr", phdr);
        PutChunk(pdta, "pbag", pbag);
        PutChunk(pdta, "pmod", pmod);
        PutChunk(pdta, "pgen", pgen);
        PutChunk(pdta, "inst", inst);
        PutChunk(pdta, "ibag", ibag);
        PutChunk(pdta, "imod", imod);
        PutChunk(pdta, "igen", igen);
        PutChunk(pdta, "shdr", shdr);

        Buf body;
        body.tag("sfbk");
        body.tag("LIST"); body.u32(static_cast<uint32_t>(info.size() + 4)); body.tag("INFO");
        body.raw(info.d.data(), info.d.size());
        body.tag("LIST"); body.u32(static_cast<uint32_t>(sdta.size() + 4)); body.tag("sdta");
        body.raw(sdta.d.data(), sdta.d.size());
        body.tag("LIST"); body.u32(static_cast<uint32_t>(pdta.size() + 4)); body.tag("pdta");
        body.raw(pdta.d.data(), pdta.d.size());

        outFile.clear();
        outFile.reserve(body.size() + 8);
        const uint32_t len = static_cast<uint32_t>(body.size());
        outFile.insert(outFile.end(), { 'R', 'I', 'F', 'F' });
        outFile.push_back(uint8_t(len));
        outFile.push_back(uint8_t(len >> 8));
        outFile.push_back(uint8_t(len >> 16));
        outFile.push_back(uint8_t(len >> 24));
        outFile.insert(outFile.end(), body.d.begin(), body.d.end());
        return true;
    }
}

WASM_EXPORT const uint8_t* awe32_export_sf2(
    const char* bankName,
    int bakeRom,
    int awe32Modulators,
    uint32_t* outSize)
{
    (void)awe32Modulators;
    if (outSize) *outSize = 0;
    if (!g_synth || g_synth->BankCount() == 0)
    {
        g_lastError = "No banks loaded to export.";
        return nullptr;
    }

    std::vector<const SoundFont::Bank*> banks;
    banks.reserve(g_synth->BankCount());
    for (size_t i = 0; i < g_synth->BankCount(); ++i)
    {
        banks.push_back(&g_synth->BankAt(i));
    }

    std::vector<int16_t> rom;
    const size_t romWords = g_synth->Core().RomSize();
    if (bakeRom != 0 && romWords > 0)
    {
        rom.resize(romWords);
        for (size_t i = 0; i < romWords; ++i)
        {
            rom[i] = g_synth->Core().ReadSample(static_cast<uint32_t>(i));
        }
    }

    const std::string name = (bankName && *bankName) ? bankName : "WadNexus AWE32 Export";
    const bool isDosDriver = (g_driverVariant == 1);

    std::string err;
    if (!Sf2Fix::ExportMergedSf2Buffer(banks, rom, bakeRom != 0, isDosDriver, name, g_exportedSf2Buffer, err))
    {
        g_lastError = err.empty() ? "ExportMergedSf2Buffer failed." : err;
        return nullptr;
    }

    if (outSize) *outSize = static_cast<uint32_t>(g_exportedSf2Buffer.size());
    return g_exportedSf2Buffer.data();
}

// Parses an XMI file from MEMFS using XmiFile::Load and converts it into a
// standard Format 0 SMF (.mid) byte buffer (60 PPQN, 120 BPM) for the TS sequencer.
WASM_EXPORT const uint8_t* awe32_xmi_to_smf(const char* xmiPath, uint32_t* outSize)
{
    if (outSize) *outSize = 0;
    if (!xmiPath || !*xmiPath)
    {
        g_lastError = "Empty XMI path";
        return nullptr;
    }

    ParsedSequence seq = XmiFile::Load(xmiPath);
    if (!seq.valid)
    {
        g_lastError = seq.errorMessage.empty() ? "Failed to parse XMI file" : seq.errorMessage;
        return nullptr;
    }

    std::vector<uint8_t> track;
    track.reserve(seq.events.size() * 4 + 16);

    uint32_t prevTick = 0;
    bool hasEndOfTrack = false;

    for (const MidiEvent& ev : seq.events)
    {
        const uint32_t delta = (ev.absoluteTick >= prevTick) ? (ev.absoluteTick - prevTick) : 0;
        prevTick = ev.absoluteTick;

        switch (ev.type)
        {
        case MidiEventType::NoteOff:
            WriteVLQ(track, delta);
            track.push_back(static_cast<uint8_t>(0x80 | (ev.channel & 0x0F)));
            track.push_back(ev.data1 & 0x7F);
            track.push_back(ev.data2 & 0x7F);
            break;

        case MidiEventType::NoteOn:
            WriteVLQ(track, delta);
            track.push_back(static_cast<uint8_t>(0x90 | (ev.channel & 0x0F)));
            track.push_back(ev.data1 & 0x7F);
            track.push_back(ev.data2 & 0x7F);
            break;

        case MidiEventType::PolyPressure:
            WriteVLQ(track, delta);
            track.push_back(static_cast<uint8_t>(0xA0 | (ev.channel & 0x0F)));
            track.push_back(ev.data1 & 0x7F);
            track.push_back(ev.data2 & 0x7F);
            break;

        case MidiEventType::ControlChange:
            WriteVLQ(track, delta);
            track.push_back(static_cast<uint8_t>(0xB0 | (ev.channel & 0x0F)));
            track.push_back(ev.data1 & 0x7F);
            track.push_back(ev.data2 & 0x7F);
            break;

        case MidiEventType::ProgramChange:
            WriteVLQ(track, delta);
            track.push_back(static_cast<uint8_t>(0xC0 | (ev.channel & 0x0F)));
            track.push_back(ev.data1 & 0x7F);
            break;

        case MidiEventType::ChannelPressure:
            WriteVLQ(track, delta);
            track.push_back(static_cast<uint8_t>(0xD0 | (ev.channel & 0x0F)));
            track.push_back(ev.data1 & 0x7F);
            break;

        case MidiEventType::PitchBend:
            WriteVLQ(track, delta);
            track.push_back(static_cast<uint8_t>(0xE0 | (ev.channel & 0x0F)));
            track.push_back(ev.data1 & 0x7F);
            track.push_back(ev.data2 & 0x7F);
            break;

        case MidiEventType::TempoChange:
        {
            const uint32_t us = (ev.tempoUsPerQuarter > 0) ? ev.tempoUsPerQuarter : 500000u;
            WriteVLQ(track, delta);
            track.push_back(0xFF);
            track.push_back(0x51);
            track.push_back(0x03);
            track.push_back(static_cast<uint8_t>((us >> 16) & 0xFF));
            track.push_back(static_cast<uint8_t>((us >> 8) & 0xFF));
            track.push_back(static_cast<uint8_t>(us & 0xFF));
            break;
        }

        case MidiEventType::EndOfTrack:
            WriteVLQ(track, delta);
            track.push_back(0xFF);
            track.push_back(0x2F);
            track.push_back(0x00);
            hasEndOfTrack = true;
            break;

        default:
            break;
        }
    }

    if (!hasEndOfTrack)
    {
        WriteVLQ(track, 0);
        track.push_back(0xFF);
        track.push_back(0x2F);
        track.push_back(0x00);
    }

    g_smfBuffer.clear();
    g_smfBuffer.reserve(22 + track.size());

    // MThd header (Format 0, 1 track, division = seq.ticksPerQuarterNote (60))
    g_smfBuffer.insert(g_smfBuffer.end(), { 'M', 'T', 'h', 'd' });
    WriteBE32(g_smfBuffer, 6);
    WriteBE16(g_smfBuffer, 0);
    WriteBE16(g_smfBuffer, 1);
    WriteBE16(g_smfBuffer, static_cast<uint16_t>(seq.ticksPerQuarterNote > 0 ? seq.ticksPerQuarterNote : 60));

    // MTrk chunk
    g_smfBuffer.insert(g_smfBuffer.end(), { 'M', 'T', 'r', 'k' });
    WriteBE32(g_smfBuffer, static_cast<uint32_t>(track.size()));
    g_smfBuffer.insert(g_smfBuffer.end(), track.begin(), track.end());

    if (outSize) *outSize = static_cast<uint32_t>(g_smfBuffer.size());
    return g_smfBuffer.data();
}

// Clean muting during a SEEK (moving the progress bar) within the Synth itself,
// without detuning the voice table, while clearing the 86Box FIFO and the volume slide.
WASM_EXPORT void awe32_panic()
{
    if (!g_synth) return;

    for (uint8_t ch = 0; ch < 16; ++ch)
    {
        g_synth->ControlChange(ch, 64, 0);   // Sustain Off
        g_synth->ControlChange(ch, 120, 0);  // All Sound Off
        g_synth->ControlChange(ch, 123, 0);  // All Notes Off
    }

    constexpr uint32_t kDrainFrames = 4096;
    if (g_pcm16Buffer.size() < kDrainFrames * 2)
        g_pcm16Buffer.resize(kDrainFrames * 2);

    g_synth->RenderBlock(g_pcm16Buffer.data(), kDrainFrames);
    g_nativeCarry.clear();
    g_resamplePos = 0.0;
}

// ---- Real-time MIDI control ------------------------------------------

// Triggers a MIDI Note On event (0x90) on the given channel (0..15), powering on the chip if needed.
WASM_EXPORT void awe32_note_on(uint8_t channel, uint8_t note, uint8_t velocity)
{
    if (!g_synth) return;
    if (!g_poweredOn) PowerOnInternal();
    g_synth->NoteOn(channel, note, velocity);
}

// Triggers a MIDI Note Off event (0x80) on the given channel (0..15).
WASM_EXPORT void awe32_note_off(uint8_t channel, uint8_t note)
{
    if (g_synth) g_synth->NoteOff(channel, note);
}

// Selects a MIDI instrument patch (0..127) on the given channel (0..15).
WASM_EXPORT void awe32_program_change(uint8_t channel, uint8_t program)
{
    if (!g_synth) return;
    if (!g_poweredOn) PowerOnInternal();
    g_synth->ProgramChange(channel, program);
}

// Dispatches a MIDI Control Change message (0..127, e.g. CC 0 Bank Select, CC 7 Volume,
// CC 10 Pan, CC 11 Expression, CC 64 Sustain, CC 91 Reverb, CC 93 Chorus) to the driver layer.
WASM_EXPORT void awe32_control_change(uint8_t channel, uint8_t controller, uint8_t value)
{
    if (!g_synth) return;
    if (!g_poweredOn) PowerOnInternal();
    g_synth->ControlChange(channel, controller, value);
}

// Sets the 14-bit signed pitch bend offset (-8192..+8191) on the given channel (0..15).
WASM_EXPORT void awe32_pitch_bend(uint8_t channel, int16_t value)
{
    if (!g_synth) return;
    if (!g_poweredOn) PowerOnInternal();
    g_synth->PitchBend(channel, value);
}

// Applies MIDI channel aftertouch pressure (0..127) to LFO1 pitch modulation depth
// on the given channel (0..15).
WASM_EXPORT void awe32_channel_pressure(uint8_t channel, uint8_t value)
{
    if (!g_synth) return;
    if (!g_poweredOn) PowerOnInternal();
    g_synth->ChannelPressure(channel, value);
}

// Sets the global AIL/master output volume scaling (0..127).
WASM_EXPORT void awe32_set_master_volume(int volume)
{
    g_masterVolume = std::clamp(volume, 0, 127);
    if (g_synth) g_synth->SetMasterVolume(g_masterVolume);
}

// Sets the 16-bit channel enable bitmask (bit 0 = channel 1, 0xFFFF = all channels enabled).
WASM_EXPORT void awe32_set_channel_mask(uint16_t mask)
{
    g_channelMask = mask;
    if (g_synth) g_synth->SetChannelMask(g_channelMask);
}

// Selects and applies one of the 8 EMU8000 hardware reverb presets (0..7).
WASM_EXPORT void awe32_set_reverb_preset(int preset)
{
    if (!g_synth) return;
    g_reverbPreset = std::clamp(preset, 0, 7);
    g_synth->Core().SetReverbPreset(g_reverbPreset);
    ApplyReverbToChip(g_reverbPreset);
}

// Selects and applies one of the 8 EMU8000 hardware chorus presets (0..7).
WASM_EXPORT void awe32_set_chorus_preset(int preset)
{
    if (!g_synth) return;
    g_chorusPreset = std::clamp(preset, 0, 7);
    g_synth->Core().SetChorusPreset(g_chorusPreset);
    ApplyChorusToChip(g_chorusPreset);
}

// Toggles the EMU8000 hardware equalizer between Creative's default boost (enabled != 0,
// levels 7/7) and flat response (enabled == 0, levels 5/5).
WASM_EXPORT void awe32_set_equalizer(int enabled)
{
    if (!g_synth) return;
    const bool on = (enabled != 0);
    g_eqBass   = on ? 7 : 5;
    g_eqTreble = on ? 7 : 5;
    g_synth->Core().SetEqualizer(on);
    ApplyEqualizerToChip(g_eqBass, g_eqTreble);
}

// Sets independent EMU8000 hardware bass and treble EQ levels (0..11, where 5 is 0 dB flat).
WASM_EXPORT void awe32_set_equalizer_levels(int bass, int treble)
{
    if (!g_synth) return;
    g_eqBass   = std::clamp(bass, 0, 11);
    g_eqTreble = std::clamp(treble, 0, 11);
    g_synth->Core().SetEqualizer(g_eqBass != 5 || g_eqTreble != 5);
    ApplyEqualizerToChip(g_eqBass, g_eqTreble);
}

// ---- Audio rendering (AudioWorklet / WAV export) --------------------

// Renders numFrames of interleaved stereo float32 audio (-1.0..+1.0), linearly resampling
// from the native 44,100 Hz EMU8000 rate when the AudioContext runs at another sample rate.
WASM_EXPORT float* awe32_render_float(uint32_t numFrames)
{
    if (!g_synth || numFrames == 0) return nullptr;
    if (!g_poweredOn) PowerOnInternal();

    const size_t totalSamples = static_cast<size_t>(numFrames) * 2;
    if (g_float32Buffer.size() < totalSamples)
        g_float32Buffer.resize(totalSamples);

    constexpr float kScale = 1.0f / 32768.0f;

    if (g_outputSampleRate == Emu8000Core::kNativeSampleRate)
    {
        if (g_pcm16Buffer.size() < totalSamples)
            g_pcm16Buffer.resize(totalSamples);

        g_synth->RenderBlock(g_pcm16Buffer.data(), numFrames);

        for (size_t i = 0; i < totalSamples; ++i)
        {
            g_float32Buffer[i] = static_cast<float>(g_pcm16Buffer[i]) * kScale;
        }
        return g_float32Buffer.data();
    }

    // Resampling from the native 44,100 Hz to the AudioWorklet sample rate (e.g., 48,000 Hz)
    const double ratio = static_cast<double>(Emu8000Core::kNativeSampleRate)
                       / static_cast<double>(g_outputSampleRate);
    const size_t neededFrames = static_cast<size_t>(g_resamplePos + ratio * numFrames) + 2;
    const size_t haveFrames   = g_nativeCarry.size() / 2;

    if (haveFrames < neededFrames)
    {
        const uint32_t toRender = static_cast<uint32_t>(neededFrames - haveFrames);
        if (g_pcm16Buffer.size() < static_cast<size_t>(toRender) * 2)
            g_pcm16Buffer.resize(static_cast<size_t>(toRender) * 2);

        g_synth->RenderBlock(g_pcm16Buffer.data(), toRender);
        g_nativeCarry.insert(g_nativeCarry.end(),
                             g_pcm16Buffer.begin(),
                             g_pcm16Buffer.begin() + static_cast<size_t>(toRender) * 2);
    }

    for (uint32_t i = 0; i < numFrames; ++i)
    {
        const double pos  = g_resamplePos + ratio * i;
        const size_t idx  = static_cast<size_t>(pos);
        const float  frac = static_cast<float>(pos - static_cast<double>(idx));

        const float l0 = static_cast<float>(g_nativeCarry[idx * 2 + 0]);
        const float r0 = static_cast<float>(g_nativeCarry[idx * 2 + 1]);
        const float l1 = static_cast<float>(g_nativeCarry[(idx + 1) * 2 + 0]);
        const float r1 = static_cast<float>(g_nativeCarry[(idx + 1) * 2 + 1]);

        g_float32Buffer[i * 2 + 0] = (l0 + (l1 - l0) * frac) * kScale;
        g_float32Buffer[i * 2 + 1] = (r0 + (r1 - r0) * frac) * kScale;
    }

    g_resamplePos += ratio * numFrames;
    const size_t consumed = static_cast<size_t>(g_resamplePos);
    if (consumed > 0)
    {
        g_nativeCarry.erase(g_nativeCarry.begin(),
                            g_nativeCarry.begin() + static_cast<ptrdiff_t>(consumed * 2));
        g_resamplePos -= static_cast<double>(consumed);
    }

    return g_float32Buffer.data();
}

// Renders numFrames of raw interleaved stereo int16 audio directly at the native 44,100 Hz
// EMU8000 sample rate.
WASM_EXPORT int16_t* awe32_render_int16(uint32_t numFrames)
{
    if (!g_synth || numFrames == 0) return nullptr;
    if (!g_poweredOn) PowerOnInternal();

    const size_t totalSamples = static_cast<size_t>(numFrames) * 2;
    if (g_pcm16Buffer.size() < totalSamples)
        g_pcm16Buffer.resize(totalSamples);

    g_synth->RenderBlock(g_pcm16Buffer.data(), numFrames);
    return g_pcm16Buffer.data();
}