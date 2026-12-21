// src/hooks/useGlobalSc55PanelState.ts
import { useState, useEffect, useCallback } from 'react';
import type { SC55RomSetType } from '../services/synths/SC55Synth';

export interface SC55PanelOverrides {
    inst: boolean[];
    level: boolean[];
    pan: boolean[];
    reverb: boolean[];
    chorus: boolean[];
    levelAll: boolean;
    panAll: boolean;
    reverbAll: boolean;
    chorusAll: boolean;
    hasManualChanges: boolean;
}

export interface GlobalSc55PanelSnapshot {
    keepPanelState: boolean;
    overrides: SC55PanelOverrides;
    poweredOffRomSet: SC55RomSetType | null;
}

const KEEP_PREF_STORAGE_KEY = 'wadnexus_sc55_keep_panel_state';
const PANEL_SNAPSHOT_SESSION_KEY = 'wadnexus_sc55_panel_overrides_v2';

export function createEmptySc55Overrides(): SC55PanelOverrides {
    return {
        inst: Array<boolean>(16).fill(false),
        level: Array<boolean>(16).fill(false),
        pan: Array<boolean>(16).fill(false),
        reverb: Array<boolean>(16).fill(false),
        chorus: Array<boolean>(16).fill(false),
        levelAll: false,
        panAll: false,
        reverbAll: false,
        chorusAll: false,
        hasManualChanges: false
    };
}

function loadInitialKeepPref(): boolean {
    try {
        return localStorage.getItem(KEEP_PREF_STORAGE_KEY) === 'true';
    } catch {
        return false;
    }
}

function loadInitialSnapshot(): GlobalSc55PanelSnapshot {
    const keepPanelState = loadInitialKeepPref();
    if (!keepPanelState) {
        return {
            keepPanelState: false,
            overrides: createEmptySc55Overrides(),
            poweredOffRomSet: null
        };
    }

    try {
        const raw = sessionStorage.getItem(PANEL_SNAPSHOT_SESSION_KEY);
        if (!raw) {
            return {
                keepPanelState: true,
                overrides: createEmptySc55Overrides(),
                poweredOffRomSet: null
            };
        }
        const parsed = JSON.parse(raw) as Partial<GlobalSc55PanelSnapshot>;
        return {
            keepPanelState: true,
            overrides: parsed.overrides
                ? { ...createEmptySc55Overrides(), ...parsed.overrides }
                : createEmptySc55Overrides(),
            poweredOffRomSet:
                parsed.poweredOffRomSet === 'mkI' || parsed.poweredOffRomSet === 'mkII'
                    ? parsed.poweredOffRomSet
                    : null
        };
    } catch {
        return {
            keepPanelState: true,
            overrides: createEmptySc55Overrides(),
            poweredOffRomSet: null
        };
    }
}

let globalState: GlobalSc55PanelSnapshot = loadInitialSnapshot();
const listeners = new Set<() => void>();

function persistAndNotify(): void {
    try {
        localStorage.setItem(KEEP_PREF_STORAGE_KEY, String(globalState.keepPanelState));
        if (globalState.keepPanelState) {
            sessionStorage.setItem(
                PANEL_SNAPSHOT_SESSION_KEY,
                JSON.stringify({
                    overrides: globalState.overrides,
                    poweredOffRomSet: globalState.poweredOffRomSet
                })
            );
        } else {
            sessionStorage.removeItem(PANEL_SNAPSHOT_SESSION_KEY);
        }
    } catch {
        // Ignore storage errors
    }

    listeners.forEach(listener => listener());
}

export function getGlobalSc55PanelState(): GlobalSc55PanelSnapshot {
    return globalState;
}

export function setGlobalKeepPanelState(enabled: boolean): GlobalSc55PanelSnapshot {
    globalState = enabled
        ? { ...globalState, keepPanelState: true }
        : {
              keepPanelState: false,
              overrides: createEmptySc55Overrides(),
              poweredOffRomSet: null
          };

    persistAndNotify();
    return globalState;
}

export function syncGlobalSc55PanelOverrides(overrides: SC55PanelOverrides): void {
    if (!globalState.keepPanelState) return;
    globalState = {
        ...globalState,
        overrides
    };
    persistAndNotify();
}

export function clearGlobalSc55PanelOverrides(): GlobalSc55PanelSnapshot {
    globalState = {
        ...globalState,
        overrides: createEmptySc55Overrides(),
        poweredOffRomSet: null
    };
    persistAndNotify();
    return globalState;
}

export function setGlobalSc55PoweredOffRomSet(romSet: SC55RomSetType | null): void {
    globalState = {
        ...globalState,
        poweredOffRomSet: globalState.keepPanelState ? romSet : null
    };
    persistAndNotify();
}

export function useGlobalSc55PanelState() {
    const [snapshot, setSnapshot] = useState<GlobalSc55PanelSnapshot>(() => globalState);

    useEffect(() => {
        const handleSync = () => setSnapshot({ ...globalState });
        listeners.add(handleSync);
        return () => {
            listeners.delete(handleSync);
        };
    }, []);

    const setKeepPanelState = useCallback((enabled: boolean) => {
        setGlobalKeepPanelState(enabled);
    }, []);

    return {
        keepPanelState: snapshot.keepPanelState,
        hasManualChanges: snapshot.overrides.hasManualChanges,
        poweredOffRomSet: snapshot.poweredOffRomSet,
        setKeepPanelState
    };
}