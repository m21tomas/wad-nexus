export interface MonsterSounds {
    sight: string;
    pain: string;
    death: string;
    active: string;
    melee: string;
    heal: string;
}

export const ARCHVILE_SOUNDS: MonsterSounds = {
    sight: '/sprites/Archvile/sounds/DSVILSIT.wav',  // vile/sight
    pain: '/sprites/Archvile/sounds/DSVIPAIN.wav',   // vile/pain
    death: '/sprites/Archvile/sounds/DSVILDTH.wav',  // vile/death
    active: '/sprites/Archvile/sounds/DSVILACT.wav', // vile/active
    melee: '/sprites/Archvile/sounds/DSVILATK.wav',  // vile/stop
    heal: '/sprites/Archvile/sounds/DSSLOP.wav'   // vile/heal
};