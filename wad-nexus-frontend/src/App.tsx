import { useState } from 'react';
import MainLayout from './components/MainLayout';
import RetroPlayerPage from './components/RetroPlayerPage';
import { FullAIArchvileViewer } from './Bestiary/Archvile/ArchvileAIComponent';
import { AudioPlayerProvider } from './context/AudioPlayerProvider';
import './App.css';
// import Bestiary from './components/Bestiary'; // Jei turi atskirus failus
// import WadFiles from './components/WadFiles';

export default function App() {
    // Valdome aktyvų langą fone
    const [activeTab, setActiveTab] = useState<'bestiary' | 'wad' | 'retro'>('bestiary');

    // Sidebar turinio generavimas
    const sidebarContent = (
        <div style={{ fontFamily: 'monospace', display: 'flex', flexDirection: 'column', gap: '15px' }}>
            <h3 style={{ color: '#ff5555', margin: '0 0 10px 0', fontSize: '1.2rem', textTransform: 'uppercase' }}>
                == NAVIGATION ==
            </h3>
            
            {/* Meniu punktai */}
            <button 
                onClick={() => setActiveTab('bestiary')}
                style={{
                    background: 'none', border: 'none', textAlign: 'left', fontSize: '1.1rem', cursor: 'pointer',
                    color: activeTab === 'bestiary' ? '#00ff00' : '#aaaaaa',
                    fontWeight: activeTab === 'bestiary' ? 'bold' : 'normal'
                }}
            >
                [ Bestiary ]
            </button>

            <button 
                onClick={() => setActiveTab('wad')}
                style={{
                    background: 'none', border: 'none', textAlign: 'left', fontSize: '1.1rem', cursor: 'pointer',
                    color: activeTab === 'wad' ? '#00ff00' : '#aaaaaa',
                    fontWeight: activeTab === 'wad' ? 'bold' : 'normal'
                }}
            >
                [ WAD Files ]
            </button>

            <button 
                onClick={() => setActiveTab('retro')}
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

    // Pagrindinio turinio atvaizdavimas pagal aktyvų meniu punktą
    const renderContent = () => {
        switch (activeTab) {
            case 'bestiary':
                return (
                    <div>
                        {/* Čia tavo dabar esantis Bestiary (pvz., Archvile AI systems) */}
                        <h2 className="text-yellow">Doom Classic Bestiary</h2>
                        <FullAIArchvileViewer />
                        <p>Archvile AI Systems block will go here...</p>
                    </div>
                );
            case 'wad':
                return (
                    <div>
                        <h2 className="text-cyan">WAD Files Database</h2>
                        <p>Wad management area...</p>
                    </div>
                );
            case 'retro':
                return <RetroPlayerPage />;
            default:
                return <div>Pasirinkite meniu punktą.</div>;
        }
    };

    return (
        <AudioPlayerProvider>
            <MainLayout sidebarContent={sidebarContent}>
                {renderContent()}
            </MainLayout>
        </AudioPlayerProvider>
    );
}