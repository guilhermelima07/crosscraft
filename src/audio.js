// =========================================================================
// SYNTHESIZED TACTILE AUDIO ENGINE (Tone.js, iOS-Safe)
// =========================================================================

export const SoundFX = {
    enabled: true,
    initialized: false,
    clickSynth: null,
    chimeSynth: null,

    unlock() {
        if (!this.enabled) return;
        try {
            const ToneLib = globalThis.Tone;
            if (typeof ToneLib === 'undefined') return;
            if (ToneLib.context && ToneLib.context.state !== 'running') {
                ToneLib.start().catch(() => {});
            }
            if (!this.initialized) {
                this.clickSynth = new ToneLib.MembraneSynth({
                    pitchDecay: 0.012,
                    octaves: 2.2,
                    oscillator: { type: 'triangle' },
                    envelope: { attack: 0.001, decay: 0.045, sustain: 0, release: 0.02 }
                }).toDestination();
                this.clickSynth.volume.value = -14;

                this.chimeSynth = new ToneLib.PolySynth(ToneLib.Synth, {
                    oscillator: { type: 'sine' },
                    envelope: { attack: 0.008, decay: 0.18, sustain: 0.05, release: 0.35 }
                }).toDestination();
                this.chimeSynth.volume.value = -13;

                this.initialized = true;
            }
        } catch (_) {
            // Fail silently on restricted browsers
        }
    },

    playTurn(isDouble) {
        if (!this.enabled) return;
        try {
            const ToneLib = globalThis.Tone;
            this.unlock();
            if (!this.clickSynth || !ToneLib) return;
            const now = ToneLib.now();
            this.clickSynth.triggerAttackRelease(isDouble ? 'G2' : 'E2', '64n', now);
            if (isDouble) {
                this.clickSynth.triggerAttackRelease('A2', '64n', now + 0.055);
            }
        } catch (_) {}
    },

    playSolved(isOptimal) {
        if (!this.enabled) return;
        try {
            const ToneLib = globalThis.Tone;
            this.unlock();
            if (!this.chimeSynth || !ToneLib) return;
            const now = ToneLib.now();
            const notes = isOptimal ? ['C5', 'E5', 'G5', 'C6'] : ['C5', 'E5', 'G5'];
            notes.forEach((n, idx) => {
                this.chimeSynth.triggerAttackRelease(n, '16n', now + idx * 0.075);
            });
        } catch (_) {}
    },

    playHint() {
        if (!this.enabled) return;
        try {
            this.unlock();
            if (!this.chimeSynth) return;
            this.chimeSynth.triggerAttackRelease('A5', '32n');
        } catch (_) {}
    },

    // WCA inspection warnings: 8s (single alert), 12s (urgent double), 15s (blindfold drop)
    playWarning(stage) {
        if (!this.enabled) return;
        try {
            const ToneLib = globalThis.Tone;
            this.unlock();
            if (!this.chimeSynth || !ToneLib) return;
            const now = ToneLib.now();
            if (stage === 8) {
                this.chimeSynth.triggerAttackRelease('F5', '16n', now);
            } else if (stage === 12) {
                this.chimeSynth.triggerAttackRelease('A5', '32n', now);
                this.chimeSynth.triggerAttackRelease('A5', '32n', now + 0.11);
            } else if (stage === 15) {
                this.chimeSynth.triggerAttackRelease('C5', '16n', now);
                this.chimeSynth.triggerAttackRelease('G4', '8n', now + 0.09);
            }
        } catch (_) {}
    },

    playQuizFeedback(correct) {
        if (!this.enabled) return;
        try {
            const ToneLib = globalThis.Tone;
            this.unlock();
            if (!this.chimeSynth || !ToneLib) return;
            const now = ToneLib.now();
            if (correct) {
                this.chimeSynth.triggerAttackRelease('E5', '32n', now);
                this.chimeSynth.triggerAttackRelease('B5', '32n', now + 0.06);
            } else {
                this.chimeSynth.triggerAttackRelease('D4', '16n', now);
                this.chimeSynth.triggerAttackRelease('C4', '16n', now + 0.09);
            }
        } catch (_) {}
    }
};
