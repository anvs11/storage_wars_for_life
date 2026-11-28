const cues = {
  bid: [{ frequency: 330, delay: 0, length: 0.07 }],
  unlock: [{ frequency: 780, delay: 0, length: 0.04 }, { frequency: 105, delay: 0.05, length: 0.3 }],
  win: [{ frequency: 220, delay: 0, length: 0.1 }, { frequency: 130, delay: 0.09, length: 0.16 }],
  reveal: [{ frequency: 440, delay: 0, length: 0.12 }, { frequency: 660, delay: 0.09, length: 0.18 }],
} as const;

export function createAuctionAudio() {
  let context: AudioContext | undefined;
  let muted = false;
  let paused = false;
  let playback = 0;
  const active = new Set<OscillatorNode>();
  let utterance: SpeechSynthesisUtterance | undefined;

  function speak(line: string): void {
    if (!('speechSynthesis' in window)) return;
    const voice = speechSynthesis.getVoices().find(voice => voice.localService && /^ru/i.test(voice.lang));
    if (!voice) return;
    if (utterance) speechSynthesis.cancel();
    const phrase = new SpeechSynthesisUtterance(line);
    phrase.voice = voice;
    phrase.lang = voice.lang;
    phrase.volume = 0.65;
    phrase.onend = phrase.onerror = () => { if (utterance === phrase) utterance = undefined; };
    utterance = phrase;
    speechSynthesis.speak(phrase);
  }

  function silence(): void {
    playback += 1;
    if (utterance) {
      speechSynthesis.cancel();
      utterance = undefined;
    }
    for (const note of active) note.stop();
    active.clear();
  }

  return {
    setMuted(value: boolean) {
      muted = value;
      if (muted) silence();
    },
    setPaused(value: boolean) {
      paused = value;
      if (paused) silence();
    },
    announce(line: string) {
      if (!muted && !paused) speak(line);
    },
    play(cue: keyof typeof cues) {
      if (muted || paused || typeof AudioContext === 'undefined') return;
      try {
        context ??= new AudioContext();
        const audio = context;
        const started = playback;
        void audio.resume().then(() => {
          if (started !== playback) return;
          for (const { frequency, delay, length } of cues[cue]) {
            const start = audio.currentTime + delay;
            const note = audio.createOscillator();
            const volume = audio.createGain();
            note.frequency.value = frequency;
            volume.gain.setValueAtTime(0.14, start);
            volume.gain.exponentialRampToValueAtTime(0.001, start + length);
            note.connect(volume).connect(audio.destination);
            note.onended = () => {
              active.delete(note);
              note.disconnect();
              volume.disconnect();
            };
            active.add(note);
            note.start(start);
            note.stop(start + length);
          }
        }).catch(() => {});
      } catch {
        // Audio is optional when playback is unavailable.
      }
    },
  };
}
