// =========================================================================
// BEST CROSS SCOUT (Dual / Full Color Neutral Inspection Drill)
// =========================================================================

import { COLOR_CSS, COLOR_DISPLAY_NAME } from '../constants.js';
import { CrossSolver } from '../solver.js';
import { SoundFX } from '../audio.js';
import { SkillStore } from '../storage.js';
import { Icons } from '../icons.js';

export class BestCrossScoutController {
    constructor({ panelEl, timerEl, phaseEl, onLoadCube, onBonusSolve, onStatsChanged, onToast }) {
        this.panelEl = panelEl;
        this.timerEl = timerEl;
        this.phaseEl = phaseEl;
        this.onLoadCube = onLoadCube;
        this.onBonusSolve = onBonusSolve;
        this.onStatsChanged = onStatsChanged;
        this.onToast = onToast;

        this.isDual = false;
        this.puzzle = null;
        this.pickedColor = null;
        this.startMs = 0;
        this.scoutLimitMs = 10000;
        this.rafId = null;
        this.active = false;
    }

    start(isDual) {
        if (typeof isDual === 'boolean') this.isDual = isDual;
        this.active = true;
        this.pickedColor = null;
        this.stopTimer();

        this.puzzle = CrossSolver.generateScoutPuzzle(this.isDual);

        this.onLoadCube({
            crossColor: 'white',
            scrambleMoves: this.puzzle.scrambleMoves,
            focusMode: false
        });

        this.startMs = performance.now();
        this.startTimer();
        this.render();
    }

    stop() {
        this.active = false;
        this.stopTimer();
    }

    startTimer() {
        this.stopTimer();
        const tick = (now) => {
            if (!this.active || this.pickedColor !== null) return;
            const elapsed = now - this.startMs;
            const remaining = Math.max(0, this.scoutLimitMs - elapsed);
            if (this.timerEl) {
                this.timerEl.textContent = remaining > 0
                    ? `${(remaining / 1000).toFixed(1)}s`
                    : `+${((elapsed - this.scoutLimitMs) / 1000).toFixed(1)}s`;
                this.timerEl.className = remaining <= 3000 && remaining > 0
                    ? 'timer-value text-amber'
                    : (remaining === 0 ? 'timer-value text-rose' : 'timer-value');
            }
            if (this.phaseEl) this.phaseEl.textContent = remaining > 0 ? 'SCOUT' : 'OVERTIME';
            this.rafId = requestAnimationFrame(tick);
        };
        this.rafId = requestAnimationFrame(tick);
    }

    stopTimer() {
        if (this.rafId) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
    }

    handlePick(color) {
        if (!this.puzzle || this.pickedColor !== null) return;
        this.pickedColor = color;
        this.stopTimer();

        const isOptimal = this.puzzle.bestColors.includes(color);
        const pickedPar = this.puzzle.resultsByColor[color].par;

        SkillStore.recordScoutAttempt({
            isDual: this.isDual,
            isOptimalPick: isOptimal,
            pickedColor: color,
            bestColors: this.puzzle.bestColors,
            pickedPar,
            bestPar: this.puzzle.bestPar
        });
        if (this.onStatsChanged) this.onStatsChanged();

        SoundFX.playQuizFeedback(isOptimal);
        if (this.phaseEl) this.phaseEl.textContent = isOptimal ? 'OPTIMAL' : 'REVEALED';

        const bestNames = this.puzzle.bestColors.map((c) => COLOR_DISPLAY_NAME[c]).join(' / ');
        if (this.onToast) {
            this.onToast(
                isOptimal
                    ? `Optimal pick — ${COLOR_DISPLAY_NAME[color]} is ${pickedPar} moves`
                    : `Shortest: ${bestNames} (${this.puzzle.bestPar}m) vs ${COLOR_DISPLAY_NAME[color]} (${pickedPar}m)`,
                isOptimal ? 'emerald' : 'amber'
            );
        }

        this.render();
    }

    render() {
        if (!this.panelEl || !this.puzzle) return;
        const p = this.puzzle;
        const revealed = this.pickedColor !== null;
        const gridCls = this.isDual ? 'scout-grid-2' : 'scout-grid-3';

        const cardsHtml = p.candidateColors.map((c) => {
            const info = p.resultsByColor[c];
            const isBest = p.bestColors.includes(c);
            const isPicked = this.pickedColor === c;

            let stateCls = '';
            let subHtml = '<span class="text-muted" style="font-size:10px;">Select</span>';
            if (revealed) {
                if (isBest) {
                    stateCls = 'is-best';
                    subHtml = `<span class="mono text-emerald" style="font-size:11px;font-weight:700;">BEST · ${info.par}m</span>`;
                } else if (isPicked) {
                    stateCls = 'is-wrong';
                    subHtml = `<span class="mono text-rose" style="font-size:11px;font-weight:700;">${info.par}m</span>`;
                } else {
                    stateCls = 'is-dim';
                    subHtml = `<span class="mono text-sec" style="font-size:11px;">${info.par}m</span>`;
                }
            }

            return `
                <button type="button" data-scout-color="${c}" ${revealed ? 'disabled' : ''} class="scout-card ${stateCls}">
                    <div class="row-gap" style="gap:6px;">
                        <span class="color-pip" style="width:10px;height:10px;background:${COLOR_CSS[c]};"></span>
                        <span style="font-size:12px;font-weight:700;">${COLOR_DISPLAY_NAME[c]}</span>
                    </div>
                    ${subHtml}
                </button>
            `;
        }).join('');

        const winningColor = p.bestColors[0];
        const winningName = COLOR_DISPLAY_NAME[winningColor];
        const winningPar = p.bestPar;

        const footerHtml = revealed ? `
            <div class="row-gap" style="padding-top:4px;">
                <button id="btn-scout-bonus" type="button" class="btn-emerald" style="flex:1;height:40px;">
                    ${Icons.cube(14)}
                    <span>Plan ${winningName} (${winningPar}m)</span>
                </button>
                <button id="btn-scout-next" type="button" class="util-btn-next" style="padding:0 16px;">
                    <span>Next</span>
                    ${Icons.arrowRight(14)}
                </button>
            </div>
        ` : `
            <div class="row-between" style="padding-top:2px;">
                <span class="text-muted" style="font-size:11px;">Orbit cube to inspect all faces, then pick the shortest cross.</span>
                <button id="btn-scout-skip" type="button" class="btn-ghost" style="height:28px;font-size:11px;">Skip</button>
            </div>
        `;

        this.panelEl.innerHTML = `
            <div class="col-gap" style="gap:10px;">
                <div class="row-between">
                    <span class="section-label" style="margin:0;">
                        ${revealed ? 'Optimal Cross Length' : 'Spot Shortest Cross'}
                    </span>
                    <div class="seg-control">
                        <button type="button" data-scout-scope="dual" class="seg-btn ${this.isDual ? 'is-active' : ''}">Dual (W/Y)</button>
                        <button type="button" data-scout-scope="cn" class="seg-btn ${!this.isDual ? 'is-active' : ''}">Full CN (6)</button>
                    </div>
                </div>

                <div class="${gridCls}">
                    ${cardsHtml}
                </div>

                ${footerHtml}
            </div>
        `;

        this.panelEl.querySelectorAll('[data-scout-scope]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const wantDual = btn.dataset.scoutScope === 'dual';
                if (wantDual !== this.isDual) this.start(wantDual);
            });
        });

        this.panelEl.querySelectorAll('[data-scout-color]').forEach((btn) => {
            btn.addEventListener('click', () => this.handlePick(btn.dataset.scoutColor));
        });

        const nextBtn = this.panelEl.querySelector('#btn-scout-next') || this.panelEl.querySelector('#btn-scout-skip');
        if (nextBtn) nextBtn.addEventListener('click', () => this.start(this.isDual));

        const bonusBtn = this.panelEl.querySelector('#btn-scout-bonus');
        if (bonusBtn && this.onBonusSolve) {
            bonusBtn.addEventListener('click', () => {
                const winInfo = p.resultsByColor[winningColor];
                this.onBonusSolve({
                    crossColor: winningColor,
                    scrambleMoves: winInfo.mappedScramble,
                    initialCrossState: winInfo.stateId,
                    optimalPar: winInfo.par,
                    optimalSolution: winInfo.optimalSolution
                });
            });
        }
    }
}
