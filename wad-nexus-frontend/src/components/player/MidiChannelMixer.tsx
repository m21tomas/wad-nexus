/**
 * @file MidiChannelMixer.tsx
 * @brief Shared 16-Channel Graphical Hardware Mixer for AWE32, Roland MT-32, and OPL3 engines.
 */

import React, { useState } from 'react';
import './MidiChannelMixer.css';

const GM_PATCH_NAMES: readonly string[] = [
    'Acoustic Grand Piano', 'Bright Acoustic Piano', 'Electric Grand Piano', 'Honky-tonk Piano',
    'Electric Piano 1', 'Electric Piano 2', 'Harpsichord', 'Clavinet',
    'Celesta', 'Glockenspiel', 'Music Box', 'Vibraphone',
    'Marimba', 'Xylophone', 'Tubular Bells', 'Dulcimer',
    'Drawbar Organ', 'Percussive Organ', 'Rock Organ', 'Church Organ',
    'Reed Organ', 'Accordion', 'Harmonica', 'Tango Accordion',
    'Acoustic Guitar (nylon)', 'Acoustic Guitar (steel)', 'Electric Guitar (jazz)', 'Electric Guitar (clean)',
    'Electric Guitar (muted)', 'Overdriven Guitar', 'Distortion Guitar', 'Guitar Harmonics',
    'Acoustic Bass', 'Electric Bass (finger)', 'Electric Bass (pick)', 'Fretless Bass',
    'Slap Bass 1', 'Slap Bass 2', 'Synth Bass 1', 'Synth Bass 2',
    'Violin', 'Viola', 'Cello', 'Contrabass',
    'Tremolo Strings', 'Pizzicato Strings', 'Orchestral Harp', 'Timpani',
    'String Ensemble 1', 'String Ensemble 2', 'SynthStrings 1', 'SynthStrings 2',
    'Choir Aahs', 'Voice Oohs', 'Synth Voice', 'Orchestra Hit',
    'Trumpet', 'Trombone', 'Tuba', 'Muted Trumpet',
    'French Horn', 'Brass Section', 'SynthBrass 1', 'SynthBrass 2',
    'Soprano Sax', 'Alto Sax', 'Tenor Sax', 'Baritone Sax',
    'Oboe', 'English Horn', 'Bassoon', 'Clarinet',
    'Piccolo', 'Flute', 'Recorder', 'Pan Flute',
    'Blown Bottle', 'Shakuhachi', 'Whistle', 'Ocarina',
    'Lead 1 (square)', 'Lead 2 (sawtooth)', 'Lead 3 (calliope)', 'Lead 4 (chiff)',
    'Lead 5 (charang)', 'Lead 6 (voice)', 'Lead 7 (fifths)', 'Lead 8 (bass + lead)',
    'Pad 1 (new age)', 'Pad 2 (warm)', 'Pad 3 (polysynth)', 'Pad 4 (choir)',
    'Pad 5 (bowed)', 'Pad 6 (metallic)', 'Pad 7 (halo)', 'Pad 8 (sweep)',
    'FX 1 (rain)', 'FX 2 (soundtrack)', 'FX 3 (crystal)', 'FX 4 (atmosphere)',
    'FX 5 (brightness)', 'FX 6 (goblins)', 'FX 7 (echoes)', 'FX 8 (sci-fi)',
    'Sitar', 'Banjo', 'Shamisen', 'Koto',
    'Kalimba', 'Bagpipe', 'Fiddle', 'Shanai',
    'Tinkle Bell', 'Agogo', 'Steel Drums', 'Woodblock',
    'Taiko Drum', 'Melodic Tom', 'Synth Drum', 'Reverse Cymbal',
    'Guitar Fret Noise', 'Breath Noise', 'Seashore', 'Bird Tweet',
    'Telephone Ring', 'Helicopter', 'Applause', 'Gunshot'
];

function formatPanLabel(pan: number): string {
    if (pan === 64) return 'C';
    if (pan < 64) return `L${64 - pan}`;
    return `R${pan - 64}`;
}

export interface MidiChannelMixerProps {
    engineTitle?: string;
    disabled: boolean;
    mutes: boolean[];
    solos: boolean[];
    volumes: number[];
    pans: number[];
    peaks: number[];
    programs: number[];
    activeChannels: boolean[];
    xmiMutedChannels?: boolean[];
    hasXmiTriggers?: boolean;
    xmiTriggerMuteEnabled?: boolean;
    showXmiTriggerButton?: boolean;
    onToggleMute: (channel: number) => void;
    onToggleSolo: (channel: number) => void;
    onVolumeChange: (channel: number, volume: number) => void;
    onPanChange: (channel: number, pan: number) => void;
    onResetChannelPan: (channel: number) => void;
    onAllOn: () => void;
    onResetVolumes: () => void;
    onResetPans: () => void;
    onToggleDrums: () => void;
    onToggleXmiTriggerMute?: () => void;
    isExpanded?: boolean;
    onToggleExpand?: () => void;
}

export const MidiChannelMixer: React.FC<MidiChannelMixerProps> = ({
    engineTitle = '16-CH MIDI MIXER',
    disabled,
    mutes,
    solos,
    volumes,
    pans,
    peaks,
    programs,
    activeChannels,
    xmiMutedChannels = [],
    hasXmiTriggers = false,
    xmiTriggerMuteEnabled = false,
    showXmiTriggerButton = false,
    onToggleMute,
    onToggleSolo,
    onVolumeChange,
    onPanChange,
    onResetChannelPan,
    onAllOn,
    onResetVolumes,
    onResetPans,
    onToggleDrums,
    onToggleXmiTriggerMute,
    isExpanded: controlledExpanded,
    onToggleExpand
}) => {
    const [internalExpanded, setInternalExpanded] = useState<boolean>(true);
    const isExpanded = controlledExpanded ?? internalExpanded;
    const handleToggleExpand = onToggleExpand ?? (() => setInternalExpanded(prev => !prev));

    const anySolo = solos.some(Boolean);
    const audibleCount = Array.from({ length: 16 }, (_, ch) =>
        anySolo ? solos[ch] && !mutes[ch] : !mutes[ch]
    ).filter(Boolean).length;

    const isDrumsMuted = Boolean(mutes[9]);

    return (
        <div className="midi-mixer-rack">
            <div className="midi-mixer-header">
                <div className="midi-mixer-title-group">
                    <span className="midi-mixer-title">{engineTitle}</span>
                    <span
                        className="midi-mixer-active-badge"
                        title="Audible MIDI channels (out of 16)"
                    >
                        {audibleCount}/16 CH
                    </span>
                </div>

                <div className="midi-mixer-toolbar">
                    <button
                        type="button"
                        className="midi-mixer-tool-btn"
                        disabled={disabled}
                        onClick={onAllOn}
                        title="Unmute all 16 channels and clear Solo states"
                    >
                        ALL ON
                    </button>

                    <button
                        type="button"
                        className="midi-mixer-tool-btn"
                        disabled={disabled}
                        onClick={onResetVolumes}
                        title="Reset all 16 channel faders to 100% unity gain"
                    >
                        RESET VOL
                    </button>

                    <button
                        type="button"
                        className="midi-mixer-tool-btn"
                        disabled={disabled}
                        onClick={onResetPans}
                        title="Reset all 16 channel stereo pan positions to track defaults"
                    >
                        RESET PAN
                    </button>

                    <button
                        type="button"
                        className={`midi-mixer-tool-btn ${isDrumsMuted ? 'is-warning-active' : ''}`}
                        disabled={disabled}
                        onClick={onToggleDrums}
                        title="Mute or unmute Percussion Channel 10"
                    >
                        <span className="midi-mixer-led" aria-hidden="true" />
                        <span>NO DRUMS</span>
                    </button>

                    {showXmiTriggerButton && onToggleXmiTriggerMute && (
                        <button
                            type="button"
                            className={`midi-mixer-tool-btn ${
                                hasXmiTriggers && xmiTriggerMuteEnabled ? 'is-active' : ''
                            }`}
                            disabled={disabled || !hasXmiTriggers}
                            onClick={onToggleXmiTriggerMute}
                            title={
                                hasXmiTriggers
                                    ? 'Toggle Miles XMIDI CC 119 callback layer muting'
                                    : 'No XMIDI CC 119 layer triggers present in this track'
                            }
                        >
                            <span className="midi-mixer-led" aria-hidden="true" />
                            <span>
                                XMI CC119:{' '}
                                {!hasXmiTriggers ? 'N/A' : xmiTriggerMuteEnabled ? 'ON' : 'OFF'}
                            </span>
                        </button>
                    )}

                    <button
                        type="button"
                        className="midi-mixer-tool-btn"
                        onClick={handleToggleExpand}
                        title={isExpanded ? 'Collapse 16-channel mixer' : 'Expand 16-channel mixer'}
                    >
                        {isExpanded ? '▲ HIDE' : '▼ SHOW'}
                    </button>
                </div>
            </div>

            {isExpanded && (
                <div className="midi-mixer-grid">
                    {Array.from({ length: 16 }, (_, ch) => {
                        const isDrums = ch === 9;
                        const isExplicitlyMuted = Boolean(mutes[ch]);
                        const isSoloed = Boolean(solos[ch]);
                        const isEffectivelyMuted = anySolo
                            ? !isSoloed || isExplicitlyMuted
                            : isExplicitlyMuted;
                        const isUsedInTrack = Boolean(activeChannels[ch]);
                        const isXmiLayerMuted =
                            hasXmiTriggers && xmiTriggerMuteEnabled && Boolean(xmiMutedChannels[ch]);

                        const vol = volumes[ch] ?? 100;
                        const pan = pans[ch] ?? 64;
                        const panLabel = formatPanLabel(pan);
                        const peak = Math.max(0, Math.min(1, peaks[ch] ?? 0));
                        const prog = programs[ch] ?? 0;
                        const patchName = isDrums
                            ? 'Standard Drum Kit (CH 10)'
                            : `${GM_PATCH_NAMES[prog] ?? 'Program'} (#${prog + 1})`;

                        const stripClasses = [
                            'midi-ch-strip',
                            isDrums ? 'is-drums' : '',
                            !isUsedInTrack && peak === 0 ? 'is-unused' : '',
                            isEffectivelyMuted ? 'is-muted' : '',
                            isSoloed ? 'is-soloed' : ''
                        ]
                            .filter(Boolean)
                            .join(' ');

                        return (
                            <div
                                key={ch}
                                className={stripClasses}
                                title={`CH ${String(ch + 1).padStart(2, '0')} — ${patchName} | Pan: ${panLabel} (${pan})${
                                    isXmiLayerMuted ? ' [Muted by XMI CC 119]' : ''
                                }`}
                            >
                                <div className="midi-ch-num-row">
                                    <span className="midi-ch-num">
                                        {String(ch + 1).padStart(2, '0')}
                                    </span>
                                    <span
                                        className={`midi-ch-note-led ${peak > 0.05 ? 'is-lit' : ''}`}
                                        aria-hidden="true"
                                    />
                                </div>

                                <div className="midi-ch-ms-row">
                                    <button
                                        type="button"
                                        className={`midi-ch-ms-btn ${
                                            isExplicitlyMuted ? 'is-mute-on' : ''
                                        }`}
                                        disabled={disabled}
                                        onClick={() => onToggleMute(ch)}
                                        aria-label={`Mute Channel ${ch + 1}`}
                                        title={`Mute Channel ${ch + 1}`}
                                    >
                                        M
                                    </button>
                                    <button
                                        type="button"
                                        className={`midi-ch-ms-btn ${
                                            isSoloed ? 'is-solo-on' : ''
                                        }`}
                                        disabled={disabled}
                                        onClick={() => onToggleSolo(ch)}
                                        aria-label={`Solo Channel ${ch + 1}`}
                                        title={`Solo Channel ${ch + 1}`}
                                    >
                                        S
                                    </button>
                                </div>

                                <div
                                    className="midi-ch-pan-box"
                                    title={`Stereo Pan (CC 10): ${panLabel} (${pan}/127). Double-click to reset to track default.`}
                                >
                                    <span
                                        className={`midi-ch-pan-val ${
                                            pan !== 64 ? 'is-panned' : ''
                                        }`}
                                    >
                                        {panLabel}
                                    </span>
                                    <div className="midi-pan-slot">
                                        <div className="midi-pan-center-tick" aria-hidden="true" />
                                        <input
                                            type="range"
                                            className="midi-ch-pan-slider"
                                            min={0}
                                            max={127}
                                            value={pan}
                                            disabled={disabled}
                                            onChange={e =>
                                                onPanChange(ch, Number(e.target.value))
                                            }
                                            onDoubleClick={() => onResetChannelPan(ch)}
                                            aria-label={`Channel ${ch + 1} Stereo Pan`}
                                        />
                                    </div>
                                </div>

                                <div className="midi-ch-fader-well">
                                    <div className="midi-fader-slot">
                                        <div className="midi-vu-track" aria-hidden="true">
                                            <div
                                                className="midi-vu-fill"
                                                style={{ height: `${Math.round(peak * 100)}%` }}
                                            />
                                        </div>
                                        <div className="midi-fader-unity-mark" aria-hidden="true" />
                                        <input
                                            type="range"
                                            className="midi-ch-slider"
                                            min={0}
                                            max={127}
                                            value={vol}
                                            disabled={disabled}
                                            onChange={e =>
                                                onVolumeChange(ch, Number(e.target.value))
                                            }
                                            onDoubleClick={() => onVolumeChange(ch, 100)}
                                            aria-label={`Channel ${ch + 1} Volume`}
                                        />
                                    </div>
                                </div>

                                <span className="midi-ch-vol-val">{vol}</span>

                                <span
                                    className={`midi-ch-prog-badge ${
                                        isXmiLayerMuted ? 'is-xmi-muted' : ''
                                    }`}
                                >
                                    {isXmiLayerMuted
                                        ? 'CC119'
                                        : isDrums
                                          ? 'DRM'
                                          : `P${String(prog + 1).padStart(2, '0')}`}
                                </span>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
};