(() => {
  "use strict";

  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  let context = null;
  let musicGain = null;
  let effectsGain = null;
  let noiseBuffer = null;
  let musicNodes = [];
  let musicTimer = null;
  let chordIndex = 0;
  let musicVolume = 0.22;
  let effectsVolume = 0.65;

  function getContext() {
    if (!AudioContextClass) throw new Error("Este navegador no tiene Web Audio API.");
    if (context) return context;
    context = new AudioContextClass();
    const master = context.createGain();
    musicGain = context.createGain();
    effectsGain = context.createGain();
    master.gain.value = 0.7;
    musicGain.gain.value = musicVolume;
    effectsGain.gain.value = effectsVolume;
    musicGain.connect(master);
    effectsGain.connect(master);
    master.connect(context.destination);

    const bufferLength = Math.floor(context.sampleRate * 0.35);
    noiseBuffer = context.createBuffer(1, bufferLength, context.sampleRate);
    const samples = noiseBuffer.getChannelData(0);
    for (let index = 0; index < bufferLength; index += 1) {
      samples[index] = (Math.random() * 2 - 1) * (1 - index / bufferLength);
    }
    return context;
  }

  function setVolumes(music, effects) {
    musicVolume = Math.max(0, Math.min(1, music));
    effectsVolume = Math.max(0, Math.min(1, effects));
    if (!context) return;
    const now = context.currentTime;
    musicGain.gain.setTargetAtTime(musicVolume, now, 0.04);
    effectsGain.gain.setTargetAtTime(effectsVolume, now, 0.02);
  }

  async function unlock() {
    const audio = getContext();
    if (audio.state === "suspended") await audio.resume();
  }

  function playTone(frequency, start, duration, type, volume, endFrequency) {
    if (!context || effectsVolume === 0) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type || "sine";
    oscillator.frequency.setValueAtTime(frequency, start);
    if (endFrequency) oscillator.frequency.exponentialRampToValueAtTime(endFrequency, start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain);
    gain.connect(effectsGain);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
  }

  function playNoise(start, duration, volume, filterFrequency) {
    if (!context || !noiseBuffer || effectsVolume === 0) return;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = noiseBuffer;
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(filterFrequency, start);
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(effectsGain);
    source.start(start);
    source.stop(start + duration);
  }

  function playShot() {
    if (!context) return;
    const now = context.currentTime;
    playTone(520, now, 0.12, "triangle", 0.16, 105);
    playNoise(now, 0.055, 0.08, 2400);
  }

  function playImpact() {
    if (!context) return;
    const now = context.currentTime;
    playTone(190, now, 0.16, "sawtooth", 0.12, 48);
    playNoise(now, 0.11, 0.13, 1100);
  }

  function playResult(result) {
    if (!context) return;
    const now = context.currentTime + 0.03;
    if (result === "victory") {
      [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
        playTone(frequency, now + index * 0.12, 0.34, "sine", 0.2);
      });
    } else if (result === "defeat") {
      [392, 311.13, 233.08, 155.56].forEach((frequency, index) => {
        playTone(frequency, now + index * 0.18, 0.44, "triangle", 0.2);
      });
      playNoise(now, 0.42, 0.06, 500);
    }
  }

  function startMusic() {
    const audio = getContext();
    if (musicNodes.length) return;
    const voices = [0, 1, 2].map((index) => {
      const oscillator = audio.createOscillator();
      const voiceGain = audio.createGain();
      oscillator.type = index === 1 ? "triangle" : "sine";
      voiceGain.gain.value = [0.12, 0.065, 0.045][index];
      oscillator.connect(voiceGain);
      voiceGain.connect(musicGain);
      oscillator.start();
      return { oscillator, voiceGain };
    });
    musicNodes = voices;
    chordIndex = 0;

    const chords = [
      [55, 82.41, 110],
      [49, 73.42, 98],
      [65.41, 98, 130.81],
      [58.27, 87.31, 116.54]
    ];
    function playChord() {
      if (!musicNodes.length) return;
      const chord = chords[chordIndex % chords.length];
      const now = audio.currentTime;
      voices.forEach((voice, index) => {
        voice.oscillator.frequency.setTargetAtTime(chord[index], now, 1.2);
      });
      chordIndex += 1;
      musicTimer = window.setTimeout(playChord, 5200);
    }
    playChord();
  }

  function stopMusic() {
    if (!context || !musicNodes.length) return;
    if (musicTimer !== null) window.clearTimeout(musicTimer);
    musicTimer = null;
    const stoppingNodes = musicNodes;
    musicNodes = [];
    const now = context.currentTime;
    stoppingNodes.forEach(({ oscillator, voiceGain }) => {
      voiceGain.gain.setTargetAtTime(0.0001, now, 0.12);
      oscillator.stop(now + 0.55);
    });
  }

  window.ArenaAudio = { unlock, setVolumes, startMusic, stopMusic, playShot, playImpact, playResult };
})();
