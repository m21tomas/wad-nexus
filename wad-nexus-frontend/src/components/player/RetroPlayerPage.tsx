/**
 * @file RetroPlayerPage.tsx
 * @brief Retro music player page with seamless multi-engine MIDI switching and breadcrumb-driven catalog browser.
 */

import { useState, useRef, useMemo, useEffect, useCallback, type ChangeEvent } from 'react';
import ChiptunePlayer from '../opl3/ChiptunePlayer';
import { MidiPlayer } from '../opl3/MidiPlayer';
import { Mt32Player } from '../mt32/Mt32Player';
import { SC55Player } from '../sc55/SC-55Player';
import { Awe32Player } from '../awe32/Awe32Player';
import { DigitalPlayer } from '../digital/DigitalPlayer';
import { useAudioPlayer } from '../../hooks/useAudioPlayer';
import { useUserMusic } from '../../hooks/useUserMusic';
import { ACCEPTED_USER_MUSIC_EXTENSIONS, isDigitalAudioTrack } from '../../context/UserMusicContext';
import { mt32Synth } from '../../services/synths/MT32Synth';
import { sc55Synth } from '../../services/synths/SC55Synth';
import { awe32Synth } from '../../services/synths/Awe32Synth';
import {
  FORMAT_LABELS,
  type MusicFormat,
  type CatalogTrack
} from '../../data/musicCatalog';
import './RetroPlayerPage.css';

type MidiSynthEngineOption = 'opl3' | 'mt32' | 'sc55' | 'awe32';

export default function RetroPlayerPage() {
  const {
    adlMidiInstance,
    selectedTrack,
    setSelectedTrack,
    forcedPlay,
    setForcedPlay,
    playbackState,
    setPlaybackState,
    stopAllAudio,
    setEngineHandoff,
    repeatMode,
    playAllMode,
    registerOnTrackEnded,
    registerOnPreviousTrack,
    registerOnNextTrack
  } = useAudioPlayer();

  const {
    allCollections,
    visibleFormats,
    activeFormat,
    setActiveFormat,
    activeCollectionId,
    setActiveCollectionId,
    addCustomFiles
  } = useUserMusic();

  // MIDI synth engine selection: 'opl3', 'mt32', 'sc55', or 'awe32'
  const [midiEngine, setMidiEngine] = useState<MidiSynthEngineOption>('opl3');

  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const collectionsInFormat = useMemo(
    () => allCollections.filter((c) => c.format === activeFormat),
    [allCollections, activeFormat]
  );

  const activeCollection = useMemo(
    () =>
      collectionsInFormat.find((c) => c.id === activeCollectionId) ??
      collectionsInFormat[0] ??
      allCollections[0],
    [collectionsInFormat, activeCollectionId, allCollections]
  );

  const handleFormatSelect = (format: MusicFormat) => {
    setActiveFormat(format);
    const firstInFormat = allCollections.find((c) => c.format === format);
    if (firstInFormat) {
      setActiveCollectionId(firstInFormat.id);
    }
  };

  const handleAddTrackButtonClick = () => {
    fileInputRef.current?.click();
  };

  const handleFilesSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const files = Array.from(fileList);
    e.target.value = '';

    await addCustomFiles(files);
  };

  const handleTrackClick = (track: CatalogTrack) => {
    if (clickTimerRef.current) clearTimeout(clickTimerRef.current);

    clickTimerRef.current = setTimeout(() => {
      if (!playbackState.isPlaying) {
        setSelectedTrack(track);
        setForcedPlay(false);
      }
    }, 220);
  };

  const handleTrackDoubleClick = (track: CatalogTrack) => {
    if (clickTimerRef.current) clearTimeout(clickTimerRef.current);

    setSelectedTrack(track);
    setForcedPlay(true);
  };

  const handleSelectMidiEngine = async (targetEngine: MidiSynthEngineOption) => {
    if (targetEngine === midiEngine) return;

    const activeEng = playbackState.activeEngine;
    const isMidiActive =
      activeEng === 'midi' ||
      activeEng === 'mt32' ||
      activeEng === 'sc55' ||
      activeEng === 'awe32';
    const wasPlaying = isMidiActive && playbackState.isPlaying;
    const wasPaused = isMidiActive && playbackState.isPaused;

    let exactSeconds = playbackState.currentTime;
    if (wasPlaying || wasPaused) {
      if (activeEng === 'sc55') {
        exactSeconds = sc55Synth.getCurrentTimeSeconds();
      } else if (activeEng === 'awe32') {
        exactSeconds = awe32Synth.getCurrentTimeSeconds();
      } else if (activeEng === 'mt32') {
        exactSeconds = mt32Synth.getCurrentTimeSeconds();
      } else if (activeEng === 'midi' && adlMidiInstance) {
        try {
          const st = await adlMidiInstance.getPlaybackState();
          exactSeconds = st.position;
        } catch {
          exactSeconds = playbackState.currentTime;
        }
      }
    }

    stopAllAudio();
    setForcedPlay(false);
    setPlaybackState(prev => ({
      ...prev,
      activeEngine: null,
      isPlaying: false,
      isPaused: false,
      currentTime: 0
    }));

    if (wasPlaying || wasPaused) {
      setEngineHandoff({
        seekSeconds: exactSeconds,
        autoPlay: wasPlaying
      });
    } else {
      setEngineHandoff(null);
    }

    setMidiEngine(targetEngine);
  };

  const getCurrentPlaylistTracks = useCallback(() => {
    if (activeCollection.tracks.some((t) => t.id === selectedTrack.id)) {
      return activeCollection.tracks;
    }
    return (
      allCollections.find((c) => c.tracks.some((t) => t.id === selectedTrack.id))?.tracks ??
      activeCollection.tracks
    );
  }, [activeCollection, allCollections, selectedTrack.id]);

  const handleTrackEnded = useCallback(() => {
    if (!playAllMode) return;

    const tracks = getCurrentPlaylistTracks();
    if (tracks.length === 0) return;

    const currentIdx = tracks.findIndex((t) => t.id === selectedTrack.id);
    const nextIdx = currentIdx + 1;

    if (nextIdx < tracks.length) {
      setSelectedTrack(tracks[nextIdx]);
      setForcedPlay(true);
    } else if (repeatMode) {
      setSelectedTrack(tracks[0]);
      setForcedPlay(true);
    }
  }, [playAllMode, repeatMode, getCurrentPlaylistTracks, selectedTrack.id, setSelectedTrack, setForcedPlay]);

  const handlePreviousTrack = useCallback(() => {
    const tracks = getCurrentPlaylistTracks();
    if (tracks.length === 0) return;

    const currentIdx = tracks.findIndex((t) => t.id === selectedTrack.id);
    const prevIdx = currentIdx <= 0 ? tracks.length - 1 : currentIdx - 1;

    setSelectedTrack(tracks[prevIdx]);
    setForcedPlay(true);
  }, [getCurrentPlaylistTracks, selectedTrack.id, setSelectedTrack, setForcedPlay]);

  const handleNextTrack = useCallback(() => {
    const tracks = getCurrentPlaylistTracks();
    if (tracks.length === 0) return;

    const currentIdx = tracks.findIndex((t) => t.id === selectedTrack.id);
    const nextIdx = currentIdx < 0 || currentIdx + 1 >= tracks.length ? 0 : currentIdx + 1;

    setSelectedTrack(tracks[nextIdx]);
    setForcedPlay(true);
  }, [getCurrentPlaylistTracks, selectedTrack.id, setSelectedTrack, setForcedPlay]);

  useEffect(() => {
    registerOnTrackEnded(handleTrackEnded);
    registerOnPreviousTrack(handlePreviousTrack);
    registerOnNextTrack(handleNextTrack);
    return () => {
      registerOnTrackEnded(null);
      registerOnPreviousTrack(null);
      registerOnNextTrack(null);
    };
  }, [
    registerOnTrackEnded,
    handleTrackEnded,
    registerOnPreviousTrack,
    handlePreviousTrack,
    registerOnNextTrack,
    handleNextTrack
  ]);

  const activeCatalogTrack = selectedTrack as CatalogTrack | undefined;
  const isDigitalFile = isDigitalAudioTrack(activeCatalogTrack);
  const isMidiFile =
    !isDigitalFile &&
    (activeCatalogTrack?.isMidi ??
      /\.(mid|midi)(?:[?#]|$)/i.test(selectedTrack?.url ?? ''));

  return (
    <div className="retro-page-container">
      {/* MIDI synthesizer selector (visible only when a MIDI file is active) */}
      {isMidiFile && (
        <div className="retro-synth-bar">
          <span className="retro-synth-label">MIDI SYNTH ENGINE:</span>

          <button
            type="button"
            onClick={() => void handleSelectMidiEngine('opl3')}
            className={`retro-synth-btn ${midiEngine === 'opl3' ? 'is-opl3' : ''}`}
          >
            [ OPL3 / libADLMIDI ]
          </button>

          <button
            type="button"
            onClick={() => void handleSelectMidiEngine('mt32')}
            className={`retro-synth-btn ${midiEngine === 'mt32' ? 'is-mt32' : ''}`}
          >
            [ Roland MT-32 (WASM) ]
          </button>

          <button
            type="button"
            onClick={() => void handleSelectMidiEngine('sc55')}
            className={`retro-synth-btn ${midiEngine === 'sc55' ? 'is-sc55' : ''}`}
          >
            [ Roland SC-55 (WASM) ]
          </button>

          <button
            type="button"
            onClick={() => void handleSelectMidiEngine('awe32')}
            className={`retro-synth-btn ${midiEngine === 'awe32' ? 'is-awe32' : ''}`}
          >
            [ SB AWE32 (WASM) ]
          </button>
        </div>
      )}

      {/* Dynamic player component rendering */}
      <div style={{ width: '100%' }}>
        {isMidiFile ? (
          midiEngine === 'mt32' ? (
            <Mt32Player
              fileUrl={selectedTrack.url}
              fallbackTitle={selectedTrack.title}
              forcedPlay={forcedPlay}
            />
          ) : midiEngine === 'sc55' ? (
            <SC55Player
              fileUrl={selectedTrack.url}
              fallbackTitle={selectedTrack.title}
              forcedPlay={forcedPlay}
            />
          ) : midiEngine === 'awe32' ? (
            <Awe32Player
              fileUrl={selectedTrack.url}
              fallbackTitle={selectedTrack.title}
              forcedPlay={forcedPlay}
            />
          ) : (
            <MidiPlayer
              fileUrl={selectedTrack.url}
              fallbackTitle={selectedTrack.title}
              forcedPlay={forcedPlay}
            />
          )
        ) : isDigitalFile ? (
          <DigitalPlayer
            fileUrl={selectedTrack.url}
            fileName={activeCatalogTrack?.fileName}
            fallbackTitle={selectedTrack.title}
            fallbackArtist={selectedTrack.composer}
            forcedPlay={forcedPlay}
          />
        ) : (
          <ChiptunePlayer
            fileUrl={selectedTrack.url}
            fallbackTitle={selectedTrack.title}
            forcedPlay={forcedPlay}
          />
        )}
      </div>

      {/* Single active playlist browser with DOS Breadcrumbs */}
      <div className="retro-catalog-panel">
        {/* DOS Breadcrumb path */}
        <div className="retro-breadcrumb-bar">
          <div className="retro-breadcrumb-trail">
            <span>PATH:</span>
            <button
              type="button"
              className="retro-crumb-btn"
              onClick={() => handleFormatSelect('featured')}
            >
              MUSIC
            </button>
            <span>\</span>
            <button
              type="button"
              className="retro-crumb-btn"
              onClick={() => handleFormatSelect(activeCollection.format)}
            >
              {activeCollection.formatLabel}
            </button>
            <span>\</span>
            <span className="retro-crumb-current">{activeCollection.gameTitle.toUpperCase()}</span>
          </div>

          <span className="retro-breadcrumb-meta">{activeCollection.subtitle}</span>
        </div>

        {/* Level 1: Format tabs + right-aligned "+ Add Track" button */}
        <div className="retro-selector-row">
          <span className="retro-selector-label">FORMAT:</span>
          {visibleFormats.map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() => handleFormatSelect(fmt)}
              className={`retro-tab-btn ${activeFormat === fmt ? 'is-active' : ''}`}
            >
              [ {FORMAT_LABELS[fmt]} ]
            </button>
          ))}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPTED_USER_MUSIC_EXTENSIONS}
            onChange={(e) => void handleFilesSelected(e)}
            style={{ display: 'none' }}
          />

          <button
            type="button"
            onClick={handleAddTrackButtonClick}
            className="retro-add-track-btn"
            title="Load local MIDI, AdPlug, or digital audio files (FLAC, MP3, OGG, M4A, WAV, OPUS, AAC, WEBM)"
          >
            + Add Track
          </button>
        </div>

        {/* Level 2: Game / WAD selector within the chosen format */}
        {collectionsInFormat.length > 1 && (
          <div className="retro-selector-row">
            <span className="retro-selector-label">GAME:</span>
            {collectionsInFormat.map((col) => (
              <button
                key={col.id}
                type="button"
                onClick={() => setActiveCollectionId(col.id)}
                className={`retro-game-btn ${activeCollection.id === col.id ? 'is-active' : ''}`}
              >
                {col.gameTitle} ({col.tracks.length})
              </button>
            ))}
          </div>
        )}

        {/* 4-column track table header */}
        <div className="retro-table-header">
          <span>TRACK TITLE</span>
          <span>LUMP ID(S)</span>
          <span>MAP / SLOT</span>
          <span style={{ textAlign: 'right' }}>COMPOSER</span>
        </div>

        {/* Single-playlist track rows */}
        <div className="retro-track-list">
          {activeCollection.tracks.map((track) => {
            const isCurrent = selectedTrack?.id === track.id;
            return (
              <button
                key={track.id}
                type="button"
                onClick={() => handleTrackClick(track)}
                onDoubleClick={() => handleTrackDoubleClick(track)}
                className={`retro-track-row ${isCurrent ? 'is-current' : ''}`}
              >
                <span>{isCurrent ? '▶ ' : '  '}{track.title}</span>
                <span className="retro-col-lumps">{track.lumps ?? '—'}</span>
                <span className="retro-col-maps">{track.maps ?? '—'}</span>
                <span className="retro-col-composer">{track.composer}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}