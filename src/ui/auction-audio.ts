import ringtoneUrl from './assets/audio/ringtone.wav';

const assets = import.meta.glob<string>('./assets/audio/{effects,music,voice}/*', {
  eager: true, import: 'default', query: '?url',
});
const tracks = Object.entries(assets).filter(([path]) => path.includes('/music/')).map(([, url]) => url);
const samples = Object.entries(assets).filter(([path]) => !path.includes('/music/')).map(([, url]) => url);

export type AuctionVoice = 'auction-start' | 'bid-ask-1' | 'bid-ask-2' | 'bid-ask-3' | 'bid-accepted'
  | 'count-once' | 'count-twice' | 'count-three' | 'sold-player' | 'sold-rival' | 'unsold';
export type SoundEffect = 'lock-cut' | 'door-open' | 'door-close' | 'bid' | 'gavel' | 'box-open'
  | 'find' | 'sale' | 'purchase' | 'notification';

const ducking = 10 ** (-15 / 20);

export function createAuctionAudio(musicVolume = .26, soundScale = 1) {
  const music = new Audio();
  music.preload = 'none';
  let context: AudioContext | undefined;
  let musicGain: GainNode;
  let effectGain: GainNode;
  let voiceGain: GainNode;
  let ringGain: GainNode;
  let muted = false;
  let paused = false;
  let ringing = false;
  let talking = false;
  let lastTrack: string | undefined;
  let queue: string[] = [];
  let voice: AudioBufferSourceNode | undefined;
  let ring: AudioBufferSourceNode | undefined;
  let voiceRequest = 0;
  let ringRequest = 0;
  let playback = 0;
  let playPending = false;
  const playing = new Set<AudioBufferSourceNode>();
  const buffers = new Map<string, Promise<AudioBuffer | undefined>>();
  const enabled = () => !muted && !paused;

  function load(url: string): Promise<AudioBuffer | undefined> {
    const audio = context!;
    let cached = buffers.get(url);
    if (!cached) {
      cached = fetch(url).then(response => {
        if (!response.ok) throw new Error('Audio unavailable');
        return response.arrayBuffer();
      }).then(data => audio.decodeAudioData(data)).catch(() => {
        buffers.delete(url);
        return undefined;
      });
      buffers.set(url, cached);
    }
    return cached;
  }

  function start(buffer: AudioBuffer, gain: GainNode, loop = false) {
    const source = context!.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.connect(gain);
    playing.add(source);
    source.onended = () => {
      playing.delete(source);
      source.disconnect();
      if (voice === source) voice = undefined;
      if (ring === source) ring = undefined;
    };
    source.start();
    return source;
  }

  function stop(source?: AudioBufferSourceNode) {
    if (source && playing.delete(source)) {
      source.stop();
      source.disconnect();
    }
  }

  function stopVoice() {
    voiceRequest += 1;
    stop(voice);
    voice = undefined;
  }

  function syncPhone() {
    if (!context) return;
    const request = ++ringRequest;
    const duck = ringing || talking;
    const now = context.currentTime;
    musicGain.gain.cancelScheduledValues(now);
    musicGain.gain.setTargetAtTime(musicVolume * (duck ? ducking : 1), now, duck ? .065 : .20);
    if (!enabled() || !ringing) {
      stop(ring);
      ring = undefined;
    } else if (!ring) {
      void load(ringtoneUrl).then(buffer => {
        if (buffer && enabled() && ringing && request === ringRequest) ring = start(buffer, ringGain, true);
      });
    }
  }

  function nextTrack() {
    if (!queue.length) {
      queue = [...tracks];
      for (let i = queue.length - 1; i > 0; i--) {
        const index = Math.floor(Math.random() * (i + 1));
        [queue[i], queue[index]] = [queue[index]!, queue[i]!];
      }
      if (queue[0] === lastTrack && queue.length > 1) queue.push(queue.shift()!);
    }
    lastTrack = queue.shift();
    if (lastTrack) music.src = lastTrack;
  }

  function resumeMusic() {
    if (!enabled() || !context || !music.paused || playPending) return;
    if (!lastTrack || music.ended || music.error) nextTrack();
    playPending = true;
    const attempt = playback;
    void music.play().catch(() => {}).finally(() => {
      playPending = false;
      if (attempt !== playback && enabled()) resumeMusic();
    });
  }
  music.addEventListener('ended', resumeMusic);

  function syncPlayback() {
    if (enabled()) {
      if (context?.state !== 'running') void context?.resume().catch(() => {});
      resumeMusic();
    } else {
      playback += 1;
      music.pause();
      stopVoice();
      for (const source of playing) stop(source);
    }
    syncPhone();
  }

  function unlock() {
    if (!enabled() || typeof AudioContext === 'undefined') return;
    if (!context) {
      context = new AudioContext();
      const channel = (gain: number) => {
        const node = context!.createGain();
        node.gain.value = gain;
        node.connect(context!.destination);
        return node;
      };
      musicGain = channel(musicVolume * (ringing || talking ? ducking : 1));
      effectGain = channel(.60 * soundScale);
      voiceGain = channel(.88 * soundScale);
      ringGain = channel(.70 * soundScale);
      context.createMediaElementSource(music).connect(musicGain);
      for (const url of [...samples, ringtoneUrl]) void load(url);
      syncPhone();
    }
    if (context.state !== 'running') void context.resume().catch(() => {});
    resumeMusic();
  }
  // Keep the gesture listeners for browsers which interrupt audio sessions.
  window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true, passive: true });
  window.addEventListener('click', unlock, { capture: true, passive: true });

  return {
    setMuted(value: boolean) {
      if (muted === value) return;
      muted = value;
      if (!muted && !context) {
        unlock();
        return;
      }
      syncPlayback();
    },
    setPaused(value: boolean) {
      if (paused === value) return;
      paused = value;
      syncPlayback();
    },
    setPhone(incoming: boolean, conversation: boolean) {
      if (ringing === incoming && talking === conversation) return;
      ringing = incoming;
      talking = conversation;
      syncPhone();
    },
    announce(line: AuctionVoice) {
      stopVoice();
      if (!context || !enabled() || ringing) return;
      const request = voiceRequest;
      void load(assets[`./assets/audio/voice/${line}.wav`]!).then(buffer => {
        if (buffer && request === voiceRequest && enabled() && !ringing) voice = start(buffer, voiceGain);
      });
    },
    stopVoice,
    play(cue: SoundEffect) {
      if (!context || !enabled()) return;
      const requested = playback;
      void load(assets[`./assets/audio/effects/${cue}.wav`]!).then(buffer => {
        if (buffer && requested === playback && enabled()) start(buffer, effectGain);
      });
    },
  };
}
