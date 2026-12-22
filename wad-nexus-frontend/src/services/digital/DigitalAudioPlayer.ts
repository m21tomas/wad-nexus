/**
 * @file DigitalAudioPlayer.ts
 * @brief Singleton HTML5 <audio> + Web Audio API playback engine for native digital audio formats.
 *        Signal chain: MediaElementSource -> [future EQ] -> stereoTap -> volumeGain -> destination.
 */

export interface DigitalAudioError {
    code: number;
    message: string;
    url: string;
}

export interface DigitalAudioCallbacks {
    onMetadata?: (info: { durationMs: number }) => void;
    onTimeUpdate?: (currentTimeSeconds: number, durationMs: number) => void;
    onEnded?: () => void;
    onPlayStateChange?: (state: 'playing' | 'paused' | 'stopped') => void;
    onError?: (error: DigitalAudioError) => void;
}

export interface UrlProbeResult {
    ok: boolean;
    reason?: string;
}

export async function probeRemoteAudioUrl(
    rawUrl: string,
    timeoutMs = 8000
): Promise<UrlProbeResult> {
    const trimmed = rawUrl.trim();
    if (!trimmed) {
        return { ok: false, reason: 'URL is empty.' };
    }

    let parsed: URL;
    try {
        parsed = new URL(trimmed, window.location.origin);
    } catch {
        return {
            ok: false,
            reason: 'Invalid URL. Enter a valid http:// or https:// audio link.'
        };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return {
            ok: false,
            reason: 'Only http:// and https:// URLs are supported.'
        };
    }

    const controller = new AbortController();
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, timeoutMs);

    try {
        // Plain GET avoids unnecessary CORS preflight from custom headers (like Range);
        // the body stream is cancelled right after headers arrive.
        const response = await fetch(parsed.href, {
            method: 'GET',
            mode: 'cors',
            signal: controller.signal
        });

        const contentType = (response.headers.get('content-type') || '').toLowerCase();

        void response.body?.cancel().catch(() => { });
        controller.abort();

        if (!response.ok) {
            return {
                ok: false,
                reason: `Remote server returned HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}.`
            };
        }

        if (contentType.includes('text/html') || contentType.includes('application/json')) {
            return {
                ok: false,
                reason: `URL returned ${contentType.split(';')[0]}, not a direct audio file.`
            };
        }

        return { ok: true };
    } catch (err) {
        if (timedOut) {
            return { ok: false, reason: 'Connection timed out while checking the URL.' };
        }

        const isCrossOrigin = parsed.origin !== window.location.origin;
        if (isCrossOrigin && err instanceof TypeError) {
            return {
                ok: false,
                reason:
                    'Blocked by CORS policy or host is unreachable. The server must allow Access-Control-Allow-Origin for Web Audio playback.'
            };
        }

        return {
            ok: false,
            reason: 'Could not reach the specified audio URL.'
        };
    } finally {
        window.clearTimeout(timeoutId);
    }
}

class DigitalAudioPlayer {
    private audioEl: HTMLAudioElement | null = null;
    private audioCtx: AudioContext | null = null;
    private mediaSourceNode: MediaElementAudioSourceNode | null = null;
    private stereoTapNode: GainNode | null = null;
    private volumeGainNode: GainNode | null = null;
    private isStopped = true;

    private callbacks: DigitalAudioCallbacks | null = null;
    private currentVolume = 0.7;
    private currentUrl = '';
    private pendingSeekSeconds: number | null = null;
    private loadToken = 0;

    public setCallbacks(callbacks: DigitalAudioCallbacks | null): void {
        this.callbacks = callbacks;
    }

    private ensureAudioElement(): HTMLAudioElement {
        if (this.audioEl) return this.audioEl;

        const audio = document.createElement('audio');
        audio.preload = 'metadata';
        audio.volume = 1; // Master volume is controlled via volumeGainNode so stereoTap stays full-scale
        audio.setAttribute('playsinline', '');

        audio.addEventListener('loadedmetadata', () => {
            if (this.pendingSeekSeconds !== null && Number.isFinite(audio.duration) && audio.duration > 0) {
                audio.currentTime = Math.max(0, Math.min(audio.duration, this.pendingSeekSeconds));
                this.pendingSeekSeconds = null;
            }
            const durationMs = this.getDurationMs();
            this.callbacks?.onMetadata?.({ durationMs });
            this.callbacks?.onTimeUpdate?.(this.getCurrentTimeSeconds(), durationMs);
        });

        audio.addEventListener('timeupdate', () => {
            this.callbacks?.onTimeUpdate?.(this.getCurrentTimeSeconds(), this.getDurationMs());
        });

        audio.addEventListener('seeked', () => {
            this.callbacks?.onTimeUpdate?.(this.getCurrentTimeSeconds(), this.getDurationMs());
        });

        audio.addEventListener('play', () => {
            this.callbacks?.onPlayStateChange?.('playing');
        });

        audio.addEventListener('pause', () => {
            // Browser fires 'pause' right before 'ended' — ignore it there so ended state wins
            if (!audio.ended && this.currentUrl && !this.isStopped) {
                this.callbacks?.onPlayStateChange?.('paused');
            }
        });

        audio.addEventListener('ended', () => {
            this.callbacks?.onEnded?.();
        });

        audio.addEventListener('error', () => {
            const mediaErr = audio.error;
            if (!mediaErr || !this.currentUrl) return;

            const messages: Record<number, string> = {
                1: 'Playback aborted.',
                2: 'Network error while loading audio stream.',
                3: 'Audio decoding failed (corrupted file or unsupported codec).',
                4: 'Audio format or source URL is not supported by this browser.'
            };

            this.callbacks?.onError?.({
                code: mediaErr.code,
                message: messages[mediaErr.code] ?? 'Unknown audio playback error.',
                url: this.currentUrl
            });
            this.callbacks?.onPlayStateChange?.('stopped');
        });

        this.audioEl = audio;
        return audio;
    }

    public ensureAudioGraph(): AudioContext {
        const audio = this.ensureAudioElement();

        if (!this.audioCtx) {
            const AudioCtxClass =
                window.AudioContext ||
                (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

            // Do not force sampleRate: keep native OS/DAC rate to avoid unnecessary resampling
            const ctx = new AudioCtxClass({ latencyHint: 'playback' });
            const source = ctx.createMediaElementSource(audio);
            const stereoTap = ctx.createGain();
            stereoTap.gain.value = 1;

            const volumeGain = ctx.createGain();
            volumeGain.gain.value = this.currentVolume;

            // Signal path (serial EQ filters will be inserted before stereoTap in a later step)
            source.connect(stereoTap);
            stereoTap.connect(volumeGain);
            volumeGain.connect(ctx.destination);

            this.audioCtx = ctx;
            this.mediaSourceNode = source;
            this.stereoTapNode = stereoTap;
            this.volumeGainNode = volumeGain;
        }

        return this.audioCtx;
    }

    public getOutputNode(): AudioNode | null {
        return this.stereoTapNode;
    }

    public getAudioContext(): AudioContext | null {
        return this.audioCtx;
    }

    public getCurrentTimeSeconds(): number {
        return this.audioEl && Number.isFinite(this.audioEl.currentTime)
            ? Math.max(0, this.audioEl.currentTime)
            : 0;
    }

    public getDurationMs(): number {
        const dur = this.audioEl?.duration;
        return dur && Number.isFinite(dur) && dur > 0 ? dur * 1000 : 0;
    }

    public setVolume(volume: number): void {
        const clamped = Math.max(0, Math.min(1, volume));
        this.currentVolume = clamped;

        if (!this.volumeGainNode || !this.audioCtx) return;

        if (this.audioCtx.state === 'running') {
            this.volumeGainNode.gain.setTargetAtTime(clamped, this.audioCtx.currentTime, 0.01);
        } else {
            this.volumeGainNode.gain.value = clamped;
        }
    }

    private applySourceUrl(audio: HTMLAudioElement, url: string): void {
        const lower = url.toLowerCase();
        const isLocalBlobOrData = lower.startsWith('blob:') || lower.startsWith('data:');

        let isCrossOrigin = false;
        if (!isLocalBlobOrData) {
            try {
                const parsed = new URL(url, window.location.origin);
                isCrossOrigin = parsed.origin !== window.location.origin;
            } catch {
                isCrossOrigin = false;
            }
        }

        if (isCrossOrigin) {
            audio.crossOrigin = 'anonymous';
        } else {
            audio.removeAttribute('crossorigin');
        }

        this.currentUrl = url;
        audio.src = url;
    }

    public load(url: string, startSeconds = 0): void {
        const audio = this.ensureAudioElement();
        this.pendingSeekSeconds = startSeconds > 0 ? startSeconds : null;

        if (this.currentUrl !== url || !audio.getAttribute('src')) {
            this.applySourceUrl(audio, url);
            audio.load();
        } else if (audio.readyState >= 1) {
            audio.currentTime = startSeconds > 0 && Number.isFinite(audio.duration)
                ? Math.min(audio.duration, startSeconds)
                : 0;
            this.pendingSeekSeconds = null;
        }
    }

    public async loadAndPlay(url: string, startSeconds = 0): Promise<void> {
        const token = ++this.loadToken;
        const ctx = this.ensureAudioGraph();
        const audio = this.ensureAudioElement();

        if (ctx.state === 'suspended') {
            await ctx.resume();
        }

        if (token !== this.loadToken) return;

        this.load(url, startSeconds);
        this.isStopped = false;
        await this.playInternal(audio, token);
    }

    public async resume(): Promise<void> {
        if (!this.currentUrl) return;
        const token = ++this.loadToken;
        const ctx = this.ensureAudioGraph();
        const audio = this.ensureAudioElement();

        if (ctx.state === 'suspended') {
            await ctx.resume();
        }

        if (token !== this.loadToken) return;
        this.isStopped = false;
        await this.playInternal(audio, token);
    }

    private async playInternal(audio: HTMLAudioElement, token: number): Promise<void> {
        try {
            await audio.play();
        } catch (err) {
            if (token !== this.loadToken) return;
            const domErr = err as DOMException | undefined;
            if (domErr?.name === 'AbortError') return;

            this.callbacks?.onError?.({
                code: 0,
                message: domErr?.name === 'NotAllowedError'
                    ? 'Autoplay blocked by browser. Click PLAY to start.'
                    : (domErr?.message || 'Failed to start digital audio playback.'),
                url: this.currentUrl
            });
        }
    }

    public pause(): void {
        if (this.isStopped) return;
        this.loadToken++;
        this.audioEl?.pause();
    }

    public stop(): void {
        this.loadToken++;
        const audio = this.audioEl;
        if (!audio) return;

        this.isStopped = true;
        audio.pause();
        this.pendingSeekSeconds = null;
        if (audio.readyState >= 1) {
            try {
                audio.currentTime = 0;
            } catch {
                // Ignore seek errors on unseekable streams
            }
        }
        this.callbacks?.onPlayStateChange?.('stopped');
    }

    public seek(seconds: number): void {
        const audio = this.audioEl;
        if (!audio || !this.currentUrl) return;

        const clamped = Math.max(0, seconds);
        if (audio.readyState >= 1 && Number.isFinite(audio.duration) && audio.duration > 0) {
            audio.currentTime = Math.min(audio.duration, clamped);
        } else {
            this.pendingSeekSeconds = clamped;
        }
    }
}

export const digitalAudioPlayer = new DigitalAudioPlayer();