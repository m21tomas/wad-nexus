import { useContext } from 'react';
import { UserMusicContext } from '../context/UserMusicContext';

export const useUserMusic = () => {
    const context = useContext(UserMusicContext);
    if (!context) {
        throw new Error('useUserMusic must be used within UserMusicProvider');
    }
    return context;
};