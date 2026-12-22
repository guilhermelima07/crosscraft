// =========================================================================
// CROSS + 1 TRACKER (Pro F2L Corner Lookahead Drill)
// =========================================================================

import {
    CORNER_SLOT_NAMES,
    MOVES,
    canonicalMoveToView,
    canonicalCornerToViewSlot,
    viewSlotToCanonicalCorner
} from '../constants.js';
import { CrossSolver } from '../solver.js';
import { SoundFX } from '../audio.js';
import { SkillStore } from '../storage.js';

export class CrossPlusOneController {
    constructor({ panelEl, onLoadPuzzle, onSelectSlotPreview, onAnimateCross, onStatsChanged, onToast }) {
        this.panelEl = panelEl;
        this.onLoadPuzzle = onLoadPuzzle;
        this.onSelectSlotPreview = onSelectSlotPreview;
        this.onAnimateCross = onAnimateCross;
        this.onStatsChanged = onStatsChanged;
        this.onToast = onToast;

        this.puzzle = null;
        this.yRot = 0;
        this.selectedSlot = null; // View-relative slot name, e.g. 'UFR'
        this.phase = 'predict';   // 'predict' | 'animating' | 'revealed'
        this.activeStepIdx = -1;
        this.wasHit = false;
        this.active = false;
    }

    start({ crossColor, depth, yRot }) {
        this.active = true;
        this.yRot = yRot || 0;
        this.selectedSlot = null;
        this.phase = 'predict';
        this.activeStepIdx = -1;
        this.wasHit = false;

        this.puzzle = CrossSolver.generateCrossPlusOnePuzzle(depth || 4);

        this.onLoadPuzzle({
            crossColor,
            scrambleMoves: this.puzzle.scrambleMoves,
            targetCornerHomePos: this.puzzle.targetCornerHomePos,
            optimalPar: this.puzzle.optimalPar
        });

        this.render();
    }

    stop() {
        this.active = false;
        this.phase = 'predict';
    }

    setViewRotation(newYRot) {
        if (!this.active) return;
        // Convert previously selected canonical slot so selection stays pinned in 3D space
        const prevCanon = this.selectedSlot ? viewSlotToCanonicalCorner(this.selectedSlot, this.yRot) : null;
        this.yRot = newYRot;
        if (prevCanon) {
            this.selectedSlot = canonicalCornerToViewSlot(prevCanon, this.yRot);
        }
        this.render();
    }

    selectSlotByCanonicalPos(canonPos) {
        if (!this.active || this.phase !== 'predict') return;
        const slotName = canonicalCornerToViewSlot(canonPos, this.yRot);
        this.selectSlot(slotName);
    }

    selectSlot(slotName) {
        if (!this.active || this.phase !== 'predict') return;
        this.selectedSlot = slotName;
        SoundFX.playTurn(false);
        const canonPos = viewSlotToCanonicalCorner(slotName, this.yRot);
        if (this.onSelectSlotPreview) {
            this.onSelectSlotPreview(canonPos, null);
        }
        this.render();
    }

    submitPrediction() {
        if (!this.active || this.phase !== 'predict' || !this.selectedSlot || !this.puzzle) return;
        this.phase = 'animating';
        this.activeStepIdx = -1;
        const predictedCanon = viewSlotToCanonicalCorner(this.selectedSlot, this.yRot);
        const actualSlot = canonicalCornerToViewSlot(this.puzzle.endPos, this.yRot);
        const hit = this.selectedSlot === actualSlot;
        this.wasHit = hit;

        this.render();

        this.onAnimateCross({
            scrambleMoves: this.puzzle.scrambleMoves,
            solutionMoves: this.puzzle.optimalSolution,
            onStep: (idx) => {
                this.activeStepIdx = idx;
                this.render();
            },
            onComplete: () => {
                if (!this.active) return;
                this.phase = 'revealed';
                this.activeStepIdx = -1;

                if (this.onSelectSlotPreview) {
                    this.onSelectSlotPreview(predictedCanon, this.puzzle.endPos);
                }

                SkillStore.recordLookaheadAttempt({
                    hit,
                    predictedSlot: this.selectedSlot,
                    actualSlot,
                    moveCount: this.puzzle.optimalSolution.length
                });
                if (this.onStatsChanged) this.onStatsChanged();
                SoundFX.playQuizFeedback(hit);

                if (this.onToast) {
                    this.onToast(
                        hit
                            ? `👀 Lookahead Hit! Corner landed cleanly at ${actualSlot}!`
                            : `Landed at ${actualSlot} (you predicted ${this.selectedSlot})`,
                        hit ? 'emerald' : 'amber'
                    );
                }
                this.render();
            }
        });
    }

    replayAnimation() {
        if (!this.active || !this.puzzle || this.phase === 'animating') return;
        const prevPhase = this.phase;
        this.phase = 'animating';
        this.activeStepIdx = -1;
        this.render();

        this.onAnimateCross({
            scrambleMoves: this.puzzle.scrambleMoves,
            solutionMoves: this.puzzle.optimalSolution,
            onStep: (idx) => {
                this.activeStepIdx = idx;
                this.render();
            },
            onComplete: () => {
                if (!this.active) return;
                this.phase = prevPhase;
                this.activeStepIdx = -1;
                this.render();
            }
        });
    }

    render() {
        if (!this.panelEl || !this.puzzle) return;
        const p = this.puzzle;
        const startSlot = canonicalCornerToViewSlot(p.startPos, this.yRot);
        const actualSlot = canonicalCornerToViewSlot(p.endPos, this.yRot);

        const moveChipsHtml = p.optimalSolution.map((canonId, idx) => {
            const viewId = canonicalMoveToView(canonId, this.yRot);
            const name = MOVES[viewId].name;
            const isActive = this.phase === 'animating' && idx === this.activeStepIdx;
            const isDone = this.phase === 'animating' && idx < this.activeStepIdx;
            const cls = isActive
                ? 'px-2 py-0.5 rounded-lg bg-fuchsia-500 text-slate-950 font-extrabold text-xs scale-105 transition-all'
                : (isDone
                    ? 'px-2 py-0.5 rounded-lg bg-slate-800 text-emerald-300 font-bold text-xs'
                    : 'px-2 py-0.5 rounded-lg bg-slate-800/90 border border-slate-700 text-cyan-300 font-bold text-xs');
            return `<span class="${cls} font-mono">${name}</span>`;
        }).join('');

        const renderSlotRow = (slots) => slots.map((slot) => {
            const isSelected = this.selectedSlot === slot;
            const isActual = this.phase === 'revealed' && slot === actualSlot;
            let cls = 'move-btn text-slate-200';

            if (this.phase === 'revealed') {
                if (isActual) {
                    cls = 'bg-emerald-600 border-2 border-emerald-300 text-slate-950 shadow-md shadow-emerald-500/30';
                } else if (isSelected && !this.wasHit) {
                    cls = 'bg-rose-900/80 border-2 border-rose-400 text-rose-200';
                } else {
                    cls = 'bg-slate-950/70 border border-slate-800 text-slate-500';
                }
            } else if (isSelected) {
                cls = 'bg-cyan-500/25 border-2 border-cyan-400 text-cyan-200 shadow-md shadow-cyan-500/20';
            }

            return `
                <button type="button" data-corner-slot="${slot}" ${this.phase !== 'predict' ? 'disabled' : ''}
                    class="${cls} rounded-xl py-2 font-mono text-xs font-extrabold transition-all">
                    ${slot}
                </button>
            `;
        }).join('');

        const topSlots = CORNER_SLOT_NAMES.slice(0, 4);    // UBL, UBR, UFL, UFR
        const bottomSlots = CORNER_SLOT_NAMES.slice(4, 8); // DBL, DBR, DFL, DFR

        let actionBarHtml = '';
        if (this.phase === 'predict') {
            const ready = Boolean(this.selectedSlot);
            actionBarHtml = `
                <button id="btn-c1-verify" type="button" ${ready ? '' : 'disabled'}
                    class="${ready ? 'action-btn-emerald text-white' : 'bg-slate-800/80 border border-slate-700/70 text-slate-400'} flex-1 py-2.5 rounded-xl text-xs font-extrabold transition-all">
                    ${ready ? `▶ Verify ${this.selectedSlot}` : 'Tap predicted landing slot (or 3D corner)'}
                </button>
            `;
        } else if (this.phase === 'animating') {
            actionBarHtml = `
                <div class="flex-1 py-2.5 rounded-xl text-xs font-bold text-center bg-fuchsia-950/50 border border-fuchsia-500/40 text-fuchsia-200">
                    👀 Tracking neon corner through cross...
                </div>
            `;
        } else {
            actionBarHtml = `
                <button id="btn-c1-replay" type="button" class="move-btn px-3.5 py-2.5 rounded-xl text-xs font-bold text-emerald-300">
                    🔁 Replay
                </button>
                <button id="btn-c1-next" type="button" class="action-btn-primary flex-1 py-2.5 rounded-xl text-xs font-extrabold text-white">
                    ${this.wasHit ? '🏆 Hit! Next Lookahead →' : `Landed ${actualSlot} · Next →`}
                </button>
            `;
        }

        this.panelEl.innerHTML = `
            <div class="flex flex-col gap-2">
                <div class="bg-slate-950/80 border border-fuchsia-500/35 rounded-xl px-2.5 py-2 flex items-center justify-between gap-2 flex-wrap">
                    <div class="flex items-center gap-1.5 text-[11px]">
                        <span class="w-2.5 h-2.5 rounded-sm bg-fuchsia-400 shadow-[0_0_8px_#e879f9] shrink-0"></span>
                        <span class="font-bold text-fuchsia-200">Start: <span class="font-mono text-white">${startSlot}</span></span>
                    </div>
                    <div class="flex items-center gap-1 flex-wrap">
                        <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-0.5">Cross:</span>
                        ${moveChipsHtml}
                    </div>
                </div>

                <div class="flex flex-col gap-1.5">
                    <div class="grid grid-cols-4 gap-1.5">
                        ${renderSlotRow(topSlots)}
                    </div>
                    <div class="grid grid-cols-4 gap-1.5">
                        ${renderSlotRow(bottomSlots)}
                    </div>
                </div>

                <div class="flex items-center gap-2">
                    ${actionBarHtml}
                </div>
            </div>
        `;

        this.panelEl.querySelectorAll('[data-corner-slot]').forEach((btn) => {
            btn.addEventListener('click', () => this.selectSlot(btn.dataset.cornerSlot));
        });

        const verifyBtn = this.panelEl.querySelector('#btn-c1-verify');
        if (verifyBtn) verifyBtn.addEventListener('click', () => this.submitPrediction());

        const replayBtn = this.panelEl.querySelector('#btn-c1-replay');
        if (replayBtn) replayBtn.addEventListener('click', () => this.replayAnimation());

        const nextBtn = this.panelEl.querySelector('#btn-c1-next');
        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                // Trigger parent's Next button flow via custom event or direct callback
                const evt = new CustomEvent('crosscraft:next-puzzle');
                window.dispatchEvent(evt);
            });
        }
    }
}
