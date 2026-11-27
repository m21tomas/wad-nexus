// src/hooks/useAudioPlayer.ts
import { useContext } from 'react';
import { AudioPlayerContext } from '../context/AudioPlayerContext';

export const useAudioPlayer = () => {
    const context = useContext(AudioPlayerContext);
    if (!context) {
        throw new Error('useAudioPlayer turi būti naudojamas viduje AudioPlayerProvider');
    }
    return context;
};