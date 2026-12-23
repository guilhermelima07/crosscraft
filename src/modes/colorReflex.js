// =========================================================================
// COLOR REFLEX FLASH QUIZ (10-Round CFOP Color Scheme Speed Drill)
// =========================================================================

import {
    ALL_CROSS_COLORS,
    COLOR_CSS,
    COLOR_DISPLAY_NAME,
    COLOR_KEY_THEME,
    CROSS_SCHEMES,
    SIDE_CYCLE,
    getOrientationColors
} from '../constants.js';
import { SoundFX } from '../audio.js';
import { SkillStore } from '../storage.js';

const ASK_TARGETS = [
    { key: 'R', label: 'Right (R)' },
    { key: 'L', label: 'Left (L)' },
    { key: 'B', label: 'Back (B)' }
];

export class ColorReflexController {
    constructor({ overlayEl, onStatsChanged, onToast }) {
        this.overlayEl = overlayEl;
        this.onStatsChanged = onStatsChanged;
        this.onToast = onToast;

        this.totalRounds = 10;
        this.roundIdx = 0;
        this.correctCount = 0;
        this.reactionTimes = [];
        this.currentQuestion = null;
        this.questionStartMs = 0;
        this.locked = false;
        this.colorPref = 'white';
        this.active = false;
    }

    start(colorPref) {
        this.colorPref = colorPref || 'white';
        this.active = true;
        this.roundIdx = 0;
        this.correctCount = 0;
        this.reactionTimes = [];
        this.locked = false;
        this.overlayEl.classList.remove('hidden');
        this.nextQuestion();
    }

    stop() {
        this.active = false;
        this.overlayEl.classList.add('hidden');
        this.overlayEl.innerHTML = '';
    }

    pickBottomColor() {
        if (this.colorPref === 'white') return 'white';
        if (this.colorPref === 'yellow') return 'yellow';
        if (this.colorPref === 'dual') return Math.random() < 0.5 ? 'white' : 'yellow';
        return ALL_CROSS_COLORS[Math.floor(Math.random() * ALL_CROSS_COLORS.length)];
    }

    nextQuestion() {
        if (this.roundIdx >= this.totalRounds) {
            this.renderSummary();
            return;
        }

        const bottom = this.pickBottomColor();
        const scheme = CROSS_SCHEMES[bottom];
        const sideColors = SIDE_CYCLE.map((f) => scheme[f]);
        const front = sideColors[Math.floor(Math.random() * sideColors.length)];
        const orient = getOrientationColors(bottom, front);
        const ask = ASK_TARGETS[Math.floor(Math.random() * ASK_TARGETS.length)];
        const answer = orient[ask.key];

        // 4 choices: the 4 side colors around this bottom color (shuffled)
        const choices = [...sideColors].sort(() => Math.random() - 0.5);

        this.currentQuestion = { bottom, front, ask, answer, choices };
        this.questionStartMs = performance.now();
        this.locked = false;
        this.renderQuestion();
    }

    renderQuestion() {
        const q = this.currentQuestion;
        const pct = Math.round((this.roundIdx / this.totalRounds) * 100);
        const bottomTheme = COLOR_KEY_THEME[q.bottom] || COLOR_KEY_THEME.white;
        const frontTheme = COLOR_KEY_THEME[q.front] || COLOR_KEY_THEME.white;

        const choiceButtonsHtml = q.choices.map((c) => {
            const theme = COLOR_KEY_THEME[c] || COLOR_KEY_THEME.white;
            return `
                <button type="button" data-reflex-choice="${c}"
                    class="move-btn py-3.5 px-3 rounded-2xl flex items-center justify-center gap-2.5 text-sm font-extrabold transition-all"
                    style="border-color: ${theme.border}">
                    <span class="w-4 h-4 rounded-full border border-slate-950/60 shrink-0" style="background-color:${COLOR_CSS[c]}"></span>
                    <span style="color:${theme.text}">${COLOR_DISPLAY_NAME[c]}</span>
                </button>
            `;
        }).join('');

        this.overlayEl.innerHTML = `
            <div class="w-full max-w-sm mx-auto bg-studio-900/95 border border-slate-700/80 rounded-3xl p-4 sm:p-5 shadow-2xl backdrop-blur-xl flex flex-col gap-3.5">
                <div class="flex items-center justify-between text-xs">
                    <span class="font-bold text-amber-300 uppercase tracking-wider">⚡ Color Reflex</span>
                    <span class="font-mono font-bold text-slate-300">Round ${this.roundIdx + 1}/${this.totalRounds} · ${this.correctCount}✓</span>
                </div>

                <div class="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div class="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-200" style="width:${pct}%"></div>
                </div>

                <div class="bg-slate-950/85 border border-slate-800 rounded-2xl p-3.5 flex flex-col items-center gap-2.5 text-center">
                    <div class="flex items-center justify-center gap-2 flex-wrap">
                        <span class="px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold flex items-center gap-1.5">
                            <span class="text-slate-400">Bottom:</span>
                            <span class="w-3 h-3 rounded-full border border-slate-950/60" style="background-color:${COLOR_CSS[q.bottom]}"></span>
                            <span style="color:${bottomTheme.text}">${COLOR_DISPLAY_NAME[q.bottom]}</span>
                        </span>
                        <span class="px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold flex items-center gap-1.5">
                            <span class="text-slate-400">Front:</span>
                            <span class="w-3 h-3 rounded-full border border-slate-950/60" style="background-color:${COLOR_CSS[q.front]}"></span>
                            <span style="color:${frontTheme.text}">${COLOR_DISPLAY_NAME[q.front]}</span>
                        </span>
                    </div>
                    <div class="text-base sm:text-lg font-extrabold text-white mt-0.5">
                        What color is on <span class="text-cyan-300">${q.ask.label}</span>?
                    </div>
                    <div id="reflex-feedback-line" class="text-[11px] font-mono text-slate-400 h-4">Tap the answer as fast as you can!</div>
                </div>

                <div class="grid grid-cols-2 gap-2.5">
                    ${choiceButtonsHtml}
                </div>
            </div>
        `;

        this.overlayEl.querySelectorAll('[data-reflex-choice]').forEach((btn) => {
            btn.addEventListener('click', () => this.handleAnswer(btn.dataset.reflexChoice, btn));
        });
    }

    handleAnswer(picked, clickedBtn) {
        if (this.locked || !this.currentQuestion) return;
        this.locked = true;

        const elapsedMs = Math.round(performance.now() - this.questionStartMs);
        const isCorrect = picked === this.currentQuestion.answer;
        this.reactionTimes.push(elapsedMs);
        if (isCorrect) this.correctCount++;

        SoundFX.playQuizFeedback(isCorrect);

        const feedbackEl = this.overlayEl.querySelector('#reflex-feedback-line');
        if (feedbackEl) {
            feedbackEl.textContent = isCorrect
                ? `✓ Correct! (${elapsedMs} ms)`
                : `✗ It's ${COLOR_DISPLAY_NAME[this.currentQuestion.answer]} (${elapsedMs} ms)`;
            feedbackEl.className = isCorrect
                ? 'text-xs font-mono font-bold text-emerald-400 h-4'
                : 'text-xs font-mono font-bold text-rose-400 h-4';
        }

        // Highlight right/wrong buttons briefly
        this.overlayEl.querySelectorAll('[data-reflex-choice]').forEach((btn) => {
            const c = btn.dataset.reflexChoice;
            if (c === this.currentQuestion.answer) {
                btn.style.background = 'linear-gradient(180deg, #065f46 0%, #064e3b 100%)';
                btn.style.borderColor = '#34d399';
            } else if (btn === clickedBtn && !isCorrect) {
                btn.style.background = 'linear-gradient(180deg, #7f1d1d 0%, #450a0a 100%)';
                btn.style.borderColor = '#f87171';
            }
        });

        this.roundIdx++;
        setTimeout(() => {
            if (this.active) this.nextQuestion();
        }, isCorrect ? 360 : 820);
    }

    renderSummary() {
        const avgMs = this.reactionTimes.length > 0
            ? Math.round(this.reactionTimes.reduce((a, b) => a + b, 0) / this.reactionTimes.length)
            : 0;
        const acc = Math.round((this.correctCount / this.totalRounds) * 100);

        SkillStore.recordColorReflexRound({
            totalQuestions: this.totalRounds,
            correctCount: this.correctCount,
            avgMs
        });
        if (this.onStatsChanged) this.onStatsChanged();
        SoundFX.playSolved(acc === 100);

        const badgeText = acc === 100 && avgMs < 1300
            ? '🏆 INSTANT COLOR FLUENCY!'
            : (acc >= 80 ? '⚡ SHARP REFLEXES!' : '🎯 KEEP DRILLING!');

        this.overlayEl.innerHTML = `
            <div class="w-full max-w-sm mx-auto bg-studio-900/95 border border-slate-700/80 rounded-3xl p-5 shadow-2xl backdrop-blur-xl flex flex-col gap-4 text-center">
                <div class="flex flex-col items-center gap-1">
                    <span class="px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                        ${badgeText}
                    </span>
                    <h3 class="text-lg font-extrabold text-white mt-1">Color Reflex Complete!</h3>
                    <p class="text-xs text-slate-400">Your WCA color-scheme reaction stats are saved.</p>
                </div>

                <div class="grid grid-cols-3 gap-2">
                    <div class="bg-slate-950/80 border border-slate-800 rounded-2xl p-2.5">
                        <div class="text-[10px] uppercase font-bold text-slate-400">Score</div>
                        <div class="font-mono text-lg font-extrabold text-cyan-300">${this.correctCount}/${this.totalRounds}</div>
                    </div>
                    <div class="bg-slate-950/80 border border-slate-800 rounded-2xl p-2.5">
                        <div class="text-[10px] uppercase font-bold text-slate-400">Accuracy</div>
                        <div class="font-mono text-lg font-extrabold text-emerald-400">${acc}%</div>
                    </div>
                    <div class="bg-slate-950/80 border border-slate-800 rounded-2xl p-2.5">
                        <div class="text-[10px] uppercase font-bold text-slate-400">Avg Speed</div>
                        <div class="font-mono text-lg font-extrabold text-amber-300">${avgMs}ms</div>
                    </div>
                </div>

                <button id="btn-reflex-again" class="action-btn-primary w-full py-2.5 rounded-xl text-sm font-bold text-white">
                    ⚡ Play 10 More Rounds
                </button>
            </div>
        `;

        const againBtn = this.overlayEl.querySelector('#btn-reflex-again');
        if (againBtn) {
            againBtn.addEventListener('click', () => this.start(this.colorPref));
        }
    }
}
