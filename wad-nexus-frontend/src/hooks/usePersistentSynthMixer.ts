import { useState, useCallback } from 'react';

export type SynthMixerEngineId = 'opl3' | 'mt32' | 'awe32';

export interface PersistedSynthMixerState {
    mutes: boolean[];
    solos: boolean[];
    userVolumes: number[];
    userPanOffsets: number[];
    isExpanded: boolean;
}

const STORAGE_KEY = 'wadnexus_synth_mixers_v1';

function createDefaultMixerState(): PersistedSynthMixerState {
    return {
        mutes: Array(16).fill(false),
        solos: Array(16).fill(false),
        userVolumes: Array(16).fill(100),
        userPanOffsets: Array(16).fill(0),
        isExpanded: true
    };
}

function sanitizeBooleanArray(val: unknown, fallback: boolean): boolean[] {
    if (!Array.isArray(val) || val.length !== 16) return Array(16).fill(fallback);
    return val.map(v => Boolean(v));
}

function sanitizeNumberArray(val: unknown, fallback: number, min: number, max: number): number[] {
    if (!Array.isArray(val) || val.length !== 16) return Array(16).fill(fallback);
    return val.map(v => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback));
}

function loadInitialStore(): Record<SynthMixerEngineId, PersistedSynthMixerState> {
    const base: Record<SynthMixerEngineId, PersistedSynthMixerState> = {
        opl3: createDefaultMixerState(),
        mt32: createDefaultMixerState(),
        awe32: createDefaultMixerState()
    };

    try {
        const raw = sessionStorage.getItem(STORAGE_KEY);
        if (!raw) return base;
        const parsed = JSON.parse(raw) as Partial<Record<SynthMixerEngineId, Partial<PersistedSynthMixerState>>>;

        (['opl3', 'mt32', 'awe32'] as SynthMixerEngineId[]).forEach(engine => {
            const entry = parsed[engine];
            if (!entry) return;
            base[engine] = {
                mutes: sanitizeBooleanArray(entry.mutes, false),
                solos: sanitizeBooleanArray(entry.solos, false),
                userVolumes: sanitizeNumberArray(entry.userVolumes, 100, 0, 127),
                userPanOffsets: sanitizeNumberArray(entry.userPanOffsets, 0, -127, 127),
                isExpanded: typeof entry.isExpanded === 'boolean' ? entry.isExpanded : true
            };
        });
    } catch {
        // Ignore storage read errors
    }

    return base;
}

const globalMixerStore: Record<SynthMixerEngineId, PersistedSynthMixerState> = loadInitialStore();

function persistStore(): void {
    try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(globalMixerStore));
    } catch {
        // Ignore storage quota/privacy errors
    }
}

export function usePersistentSynthMixer(engineId: SynthMixerEngineId) {
    const [mixerState, setLocalState] = useState<PersistedSynthMixerState>(() => globalMixerStore[engineId]);

    const updateEngineState = useCallback(
        (updater: (prev: PersistedSynthMixerState) => PersistedSynthMixerState) => {
            const next = updater(globalMixerStore[engineId]);
            globalMixerStore[engineId] = next;
            persistStore();
            setLocalState(next);
            return next;
        },
        [engineId]
    );

    const setMutes = useCallback(
        (updater: boolean[] | ((prev: boolean[]) => boolean[])) => {
            return updateEngineState(prev => ({
                ...prev,
                mutes: typeof updater === 'function' ? updater(prev.mutes) : updater
            })).mutes;
        },
        [updateEngineState]
    );

    const setSolos = useCallback(
        (updater: boolean[] | ((prev: boolean[]) => boolean[])) => {
            return updateEngineState(prev => ({
                ...prev,
                solos: typeof updater === 'function' ? updater(prev.solos) : updater
            })).solos;
        },
        [updateEngineState]
    );

    const setUserVolumes = useCallback(
        (updater: number[] | ((prev: number[]) => number[])) => {
            return updateEngineState(prev => ({
                ...prev,
                userVolumes: typeof updater === 'function' ? updater(prev.userVolumes) : updater
            })).userVolumes;
        },
        [updateEngineState]
    );

    const setUserPanOffsets = useCallback(
        (updater: number[] | ((prev: number[]) => number[])) => {
            return updateEngineState(prev => ({
                ...prev,
                userPanOffsets: typeof updater === 'function' ? updater(prev.userPanOffsets) : updater
            })).userPanOffsets;
        },
        [updateEngineState]
    );

    const toggleExpanded = useCallback(() => {
        updateEngineState(prev => ({
            ...prev,
            isExpanded: !prev.isExpanded
        }));
    }, [updateEngineState]);

    return {
        mixerState,
        setMutes,
        setSolos,
        setUserVolumes,
        setUserPanOffsets,
        toggleExpanded
    };
}