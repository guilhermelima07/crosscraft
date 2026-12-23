// =========================================================================
// COLOR REFLEX FLASH QUIZ (10-Round CFOP Color Scheme Speed Drill)
// =========================================================================

import {
    ALL_CROSS_COLORS,
    COLOR_CSS,
    COLOR_DISPLAY_NAME,
    CROSS_SCHEMES,
    SIDE_CYCLE,
    getOrientationColors
} from '../constants.js';
import { SoundFX } from '../audio.js';
import { SkillStore } from '../storage.js';
import { Icons } from '../icons.js';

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
        const choices = [...sideColors].sort(() => Math.random() - 0.5);

        this.currentQuestion = { bottom, front, ask, answer, choices };
        this.questionStartMs = performance.now();
        this.locked = false;
        this.renderQuestion();
    }

    renderQuestion() {
        const q = this.currentQuestion;
        const pct = Math.round((this.roundIdx / this.totalRounds) * 100);

        const choiceButtonsHtml = q.choices.map((c) => `
            <button type="button" data-reflex-choice="${c}" class="reflex-choice-btn">
                <span class="color-pip" style="width:12px;height:12px;background:${COLOR_CSS[c]};"></span>
                <span>${COLOR_DISPLAY_NAME[c]}</span>
            </button>
        `).join('');

        this.overlayEl.innerHTML = `
            <div class="reflex-card">
                <div class="row-between">
                    <span class="row-gap" style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:var(--text-secondary);">
                        ${Icons.bolt(14)} Color Reflex
                    </span>
                    <span class="mono text-sec" style="font-size:12px;font-weight:600;">
                        ${this.roundIdx + 1}/${this.totalRounds} · ${this.correctCount} correct
                    </span>
                </div>

                <div class="reflex-progress-track">
                    <div class="reflex-progress-fill" style="width:${pct}%"></div>
                </div>

                <div class="reflex-prompt-box">
                    <div class="row-gap" style="flex-wrap:wrap;justify-content:center;">
                        <span class="telemetry-pill" style="height:28px;">
                            <span class="text-muted">BOTTOM</span>
                            <span class="color-pip" style="background:${COLOR_CSS[q.bottom]};"></span>
                            <span>${COLOR_DISPLAY_NAME[q.bottom]}</span>
                        </span>
                        <span class="telemetry-pill" style="height:28px;">
                            <span class="text-muted">FRONT</span>
                            <span class="color-pip" style="background:${COLOR_CSS[q.front]};"></span>
                            <span>${COLOR_DISPLAY_NAME[q.front]}</span>
                        </span>
                    </div>
                    <div style="font-size:17px;font-weight:700;letter-spacing:-0.02em;color:var(--text-primary);">
                        What is on <span style="text-decoration:underline;text-underline-offset:4px;text-decoration-color:rgba(255,255,255,0.35);">${q.ask.label}</span>?
                    </div>
                    <div id="reflex-feedback-line" class="mono text-muted" style="font-size:11px;min-height:16px;">Select the matching side color</div>
                </div>

                <div class="reflex-choices">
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
                ? `Correct · ${elapsedMs} ms`
                : `Answer: ${COLOR_DISPLAY_NAME[this.currentQuestion.answer]} · ${elapsedMs} ms`;
            feedbackEl.className = isCorrect ? 'mono text-emerald' : 'mono text-rose';
            feedbackEl.style.fontSize = '11px';
            feedbackEl.style.fontWeight = '700';
        }

        this.overlayEl.querySelectorAll('[data-reflex-choice]').forEach((btn) => {
            const c = btn.dataset.reflexChoice;
            if (c === this.currentQuestion.answer) {
                btn.classList.add('is-correct');
            } else if (btn === clickedBtn && !isCorrect) {
                btn.classList.add('is-wrong');
            }
        });

        this.roundIdx++;
        setTimeout(() => {
            if (this.active) this.nextQuestion();
        }, isCorrect ? 340 : 800);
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
            ? 'INSTANT FLUENCY'
            : (acc >= 80 ? 'SHARP REFLEX' : 'SESSION SAVED');

        this.overlayEl.innerHTML = `
            <div class="reflex-card" style="text-align:center;">
                <div style="display:flex;flex-direction:column;align-items:center;gap:6px;">
                    <span class="status-badge ${acc >= 80 ? 'emerald' : 'neutral'}">${badgeText}</span>
                    <h3 class="modal-title" style="font-size:18px;margin-top:2px;">Color Reflex Complete</h3>
                    <p class="modal-subtitle" style="margin:0;">Reaction speed &amp; accuracy logged to Skill Profile.</p>
                </div>

                <div class="metric-grid-3">
                    <div class="metric-box">
                        <div class="metric-label">Score</div>
                        <div class="metric-val">${this.correctCount}/${this.totalRounds}</div>
                    </div>
                    <div class="metric-box">
                        <div class="metric-label">Accuracy</div>
                        <div class="metric-val text-emerald">${acc}%</div>
                    </div>
                    <div class="metric-box">
                        <div class="metric-label">Avg Speed</div>
                        <div class="metric-val text-amber">${avgMs}ms</div>
                    </div>
                </div>

                <button id="btn-reflex-again" type="button" class="btn-primary" style="width:100%;height:40px;">
                    ${Icons.bolt(14)} Run 10 More Rounds
                </button>
            </div>
        `;

        const againBtn = this.overlayEl.querySelector('#btn-reflex-again');
        if (againBtn) {
            againBtn.addEventListener('click', () => this.start(this.colorPref));
        }
    }
}
