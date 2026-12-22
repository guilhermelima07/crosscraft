// =========================================================================
// BEST CROSS SCOUT (Dual / Full Color Neutral Inspection Drill)
// =========================================================================

import {
    COLOR_CSS,
    COLOR_DISPLAY_NAME,
    COLOR_KEY_THEME
} from '../constants.js';
import { CrossSolver } from '../solver.js';
import { SoundFX } from '../audio.js';
import { SkillStore } from '../storage.js';

export class BestCrossScoutController {
    constructor({ panelEl, timerEl, phaseEl, onLoadCube, onBonusSolve, onStatsChanged, onToast }) {
        this.panelEl = panelEl;
        this.timerEl = timerEl;
        this.phaseEl = phaseEl;
        this.onLoadCube = onLoadCube;
        this.onBonusSolve = onBonusSolve;
        this.onStatsChanged = onStatsChanged;
        this.onToast = onToast;

        this.isDual = false; // false = Full CN (6 colors), true = Dual (White / Yellow)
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

        // Load full-color 3D cube with white bottom as neutral viewing orientation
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
                    ? 'font-mono text-lg sm:text-2xl font-extrabold tracking-tight text-amber-400 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] leading-none'
                    : (remaining === 0
                        ? 'font-mono text-lg sm:text-2xl font-extrabold tracking-tight text-rose-400 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] leading-none'
                        : 'font-mono text-lg sm:text-2xl font-extrabold tracking-tight text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] leading-none');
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
        if (this.phaseEl) this.phaseEl.textContent = isOptimal ? 'OPTIMAL!' : 'REVEALED';

        const bestNames = this.puzzle.bestColors.map((c) => COLOR_DISPLAY_NAME[c]).join(' / ');
        if (this.onToast) {
            this.onToast(
                isOptimal
                    ? `🏆 Optimal pick! ${COLOR_DISPLAY_NAME[color]} is ${pickedPar} moves!`
                    : `Best was ${bestNames} (${this.puzzle.bestPar}m) vs ${COLOR_DISPLAY_NAME[color]} (${pickedPar}m)`,
                isOptimal ? 'emerald' : 'amber'
            );
        }

        this.render();
    }

    render() {
        if (!this.panelEl || !this.puzzle) return;
        const p = this.puzzle;
        const revealed = this.pickedColor !== null;
        const gridCols = this.isDual ? 'grid-cols-2' : 'grid-cols-3';

        const cardsHtml = p.candidateColors.map((c) => {
            const theme = COLOR_KEY_THEME[c] || COLOR_KEY_THEME.white;
            const info = p.resultsByColor[c];
            const isBest = p.bestColors.includes(c);
            const isPicked = this.pickedColor === c;

            let stateClasses = 'move-btn';
            let badgeHtml = '';
            if (revealed) {
                if (isBest) {
                    stateClasses = 'bg-emerald-950/90 border-2 border-emerald-400 shadow-lg shadow-emerald-500/20';
                    badgeHtml = `<span class="font-mono text-xs font-extrabold text-emerald-300">🏆 ${info.par}m</span>`;
                } else if (isPicked) {
                    stateClasses = 'bg-rose-950/85 border-2 border-rose-400';
                    badgeHtml = `<span class="font-mono text-xs font-bold text-rose-300">${info.par}m</span>`;
                } else {
                    stateClasses = 'bg-slate-950/75 border border-slate-800 opacity-70';
                    badgeHtml = `<span class="font-mono text-xs font-semibold text-slate-400">${info.par}m</span>`;
                }
            }

            return `
                <button type="button" data-scout-color="${c}" ${revealed ? 'disabled' : ''}
                    class="${stateClasses} rounded-2xl py-2.5 px-2 flex flex-col items-center justify-center gap-1 transition-all"
                    ${!revealed ? `style="border-color:${theme.border}"` : ''}>
                    <div class="flex items-center gap-1.5">
                        <span class="w-3.5 h-3.5 rounded-full border border-slate-950/60 shrink-0" style="background-color:${COLOR_CSS[c]}"></span>
                        <span class="text-xs font-extrabold" style="color:${theme.text}">${COLOR_DISPLAY_NAME[c]}</span>
                    </div>
                    ${revealed ? badgeHtml : '<span class="text-[10px] text-slate-400 font-medium">Tap if best</span>'}
                </button>
            `;
        }).join('');

        const winningColor = p.bestColors[0];
        const winningName = COLOR_DISPLAY_NAME[winningColor];
        const winningPar = p.bestPar;

        const footerHtml = revealed ? `
            <div class="flex items-center gap-2 pt-0.5">
                <button id="btn-scout-bonus" type="button"
                    class="action-btn-emerald flex-1 py-2.5 px-3 rounded-xl text-xs font-extrabold text-white flex items-center justify-center gap-1.5">
                    <span>🧠</span>
                    <span>Bonus: Plan ${winningName} (${winningPar}m)</span>
                </button>
                <button id="btn-scout-next" type="button"
                    class="action-btn-primary py-2.5 px-4 rounded-xl text-xs font-extrabold text-white">
                    Next →
                </button>
            </div>
        ` : `
            <div class="flex items-center justify-between gap-2 text-[11px] text-slate-400 px-0.5">
                <span>Drag cube to scan all faces, then tap the shortest cross!</span>
                <button id="btn-scout-skip" type="button" class="text-cyan-300 font-bold hover:text-white shrink-0">Skip →</button>
            </div>
        `;

        this.panelEl.innerHTML = `
            <div class="flex flex-col gap-2">
                <div class="flex items-center justify-between gap-2">
                    <span class="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        ${revealed ? 'Optimal Cross Length by Color' : 'Which Cross Is Shortest?'}
                    </span>
                    <div class="inline-flex bg-slate-950/90 border border-slate-800 rounded-xl p-0.5 text-[11px] font-bold">
                        <button type="button" data-scout-scope="dual"
                            class="px-2.5 py-1 rounded-lg transition-all ${this.isDual ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}">
                            🌗 Dual
                        </button>
                        <button type="button" data-scout-scope="cn"
                            class="px-2.5 py-1 rounded-lg transition-all ${!this.isDual ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}">
                            🌈 Full CN
                        </button>
                    </div>
                </div>

                <div class="grid ${gridCols} gap-2">
                    ${cardsHtml}
                </div>

                ${footerHtml}
            </div>
        `;

        this.panelEl.querySelectorAll('[data-scout-scope]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const wantDual = btn.dataset.scoutScope === 'dual';
                if (wantDual !== this.isDual) {
                    this.start(wantDual);
                }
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
