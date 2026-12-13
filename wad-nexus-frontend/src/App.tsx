import { useState } from 'react';
import MainLayout from './components/layout/MainLayout';
import RetroPlayerPage from './components/player/RetroPlayerPage';
import { FullAIArchvileViewer } from './Bestiary/Archvile/ArchvileAIComponent';
import { AudioPlayerProvider } from './context/AudioPlayerProvider';
import { UserMusicProvider } from './context/UserMusicProvider';
import './App.css';

type NavTab = 'bestiary' | 'wad' | 'retro';

export default function App() {
    const [activeTab, setActiveTab] = useState<NavTab>('bestiary');
    const [hasVisitedRetro, setHasVisitedRetro] = useState(false);

    const handleSelectTab = (tab: NavTab) => {
        if (tab === 'retro') {
            setHasVisitedRetro(true);
        }
        setActiveTab(tab);
    };

    const sidebarContent = (
        <div style={{ fontFamily: 'monospace', display: 'flex', flexDirection: 'column', gap: '15px' }}>
            <h3 style={{ color: '#ff5555', margin: '0 0 10px 0', fontSize: '1.2rem', textTransform: 'uppercase' }}>
                == NAVIGATION ==
            </h3>

            <button
                onClick={() => handleSelectTab('bestiary')}
                style={{
                    background: 'none', border: 'none', textAlign: 'left', fontSize: '1.1rem', cursor: 'pointer',
                    color: activeTab === 'bestiary' ? '#00ff00' : '#aaaaaa',
                    fontWeight: activeTab === 'bestiary' ? 'bold' : 'normal'
                }}
            >
                [ Bestiary ]
            </button>

            <button
                onClick={() => handleSelectTab('wad')}
                style={{
                    background: 'none', border: 'none', textAlign: 'left', fontSize: '1.1rem', cursor: 'pointer',
                    color: activeTab === 'wad' ? '#00ff00' : '#aaaaaa',
                    fontWeight: activeTab === 'wad' ? 'bold' : 'normal'
                }}
            >
                [ WAD Files ]
            </button>

            <button
                onClick={() => handleSelectTab('retro')}
                style={{
                    background: 'none', border: 'none', textAlign: 'left', fontSize: '1.1rem', cursor: 'pointer',
                    color: activeTab === 'retro' ? '#00ff00' : '#aaaaaa',
                    fontWeight: activeTab === 'retro' ? 'bold' : 'normal'
                }}
            >
                [ Retro Player ]
            </button>
        </div>
    );

    const renderContent = () => {
        return (
            <>
                {activeTab === 'bestiary' && (
                    <div>
                        <h2 className="text-yellow">Doom Classic Bestiary</h2>
                        <FullAIArchvileViewer />
                        <p>Archvile AI Systems block will go here...</p>
                    </div>
                )}

                {activeTab === 'wad' && (
                    <div>
                        <h2 className="text-cyan">WAD Files Database</h2>
                        <p>Wad management area...</p>
                    </div>
                )}

                {hasVisitedRetro && (
                    <div style={{ display: activeTab === 'retro' ? 'block' : 'none' }}>
                        <RetroPlayerPage />
                    </div>
                )}
            </>
        );
    };

    return (
        <AudioPlayerProvider>
            <UserMusicProvider>
                <MainLayout sidebarContent={sidebarContent}>
                    {renderContent()}
                </MainLayout>
            </UserMusicProvider>
        </AudioPlayerProvider>
    );
}