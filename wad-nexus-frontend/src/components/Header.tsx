import { useState, useEffect } from 'react';
import './Header.css';

export default function Header() {
    const [doomguyState, setDoomguyState] = useState<string>('STRAIGHT');

    useEffect(() => {
        const interval = setInterval(() => {
            if (doomguyState === 'OOF') return;

            const rand = Math.random();
            if (rand < 0.7) {
                setDoomguyState('STRAIGHT');
            } else if (rand < 0.85  ) {
                setDoomguyState('LEFT');
            } else {
                setDoomguyState('RIGHT');
            }
        }, 1000); // Kiekvieną 2.5 sekundės sugalvojamas naujas žvilgsnis

        return () => clearInterval(interval);
    }, [doomguyState]);

    const handleHeadClick = () => {
        setDoomguyState('OOF');
        setTimeout(() => {
            setDoomguyState('STRAIGHT');
        }, 1500);
    };

    const getSpriteUrl = () => {
        switch (doomguyState) {
            case 'STRAIGHT':  return '/sprites/MarineHead/STFST01.png';
            case 'LEFT':      return '/sprites/MarineHead/STFST02.png';
            case 'RIGHT':     return '/sprites/MarineHead/STFST00.png';
            case 'EVIL_GRIN': return '/sprites/MarineHead/STFEVL0.png';
            case 'OOF':       return '/sprites/MarineHead/STFOUCH0.png';
            default:          return '/sprites/MarineHead/STFST01.png';
        }
    };

    return (
        <header className="doom-header">
            {/* Tekstinis užrašas viršuje */}
            <h1 className="doom-header-title" >
                Wadnexus
            </h1>

            {/* Doomguy veidas apvaliame rėmelyje */}
            <div
                className="doomguy-status-bar"
                onClick={handleHeadClick}
            >
                <img
                    className="MarineHeadSprite"
                    src={getSpriteUrl()}
                    alt="Doom Marine Status"
                />
            </div>
        </header>
    );
}