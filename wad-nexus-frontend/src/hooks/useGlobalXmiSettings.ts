// src/hooks/useGlobalXmiSettings.ts
import { useState, useEffect, useCallback } from 'react';

const STORAGE_KEY = 'wadnexus_xmi_mute_triggers_v1';
const SYNC_EVENT = 'wadnexus-xmi-settings-changed';

export function getGlobalMuteXmiTriggers(): boolean {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw === null) return false; // By default: CC 119 ON
        return raw === 'true';
    } catch {
        return false;
    }
}

export function setGlobalMuteXmiTriggers(mute: boolean): void {
    try {
        localStorage.setItem(STORAGE_KEY, String(mute));
    } catch {
        // Ignore storage errors
    }
    window.dispatchEvent(new CustomEvent<boolean>(SYNC_EVENT, { detail: mute }));
}

export function useGlobalXmiSettings() {
    const [muteXmiTriggers, setMuteState] = useState<boolean>(() =>
        getGlobalMuteXmiTriggers()
    );

    useEffect(() => {
        const handleSync = (e: Event) => {
            const customEvent = e as CustomEvent<boolean>;
            if (typeof customEvent.detail === 'boolean') {
                setMuteState(customEvent.detail);
            } else {
                setMuteState(getGlobalMuteXmiTriggers());
            }
        };

        const handleStorage = (e: StorageEvent) => {
            if (e.key === STORAGE_KEY) {
                setMuteState(getGlobalMuteXmiTriggers());
            }
        };

        window.addEventListener(SYNC_EVENT, handleSync);
        window.addEventListener('storage', handleStorage);
        return () => {
            window.removeEventListener(SYNC_EVENT, handleSync);
            window.removeEventListener('storage', handleStorage);
        };
    }, []);

    const updateMuteXmiTriggers = useCallback((nextMute: boolean) => {
        setMuteState(nextMute);
        setGlobalMuteXmiTriggers(nextMute);
    }, []);

    return {
        muteXmiTriggers,
        setMuteXmiTriggers: updateMuteXmiTriggers
    };
}