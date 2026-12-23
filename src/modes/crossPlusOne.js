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
import { Icons } from '../icons.js';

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
        this.selectedSlot = null;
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
                            ? `Lookahead hit — corner landed at ${actualSlot}`
                            : `Landed at ${actualSlot} (predicted ${this.selectedSlot})`,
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
            const cls = isActive ? 'move-token is-active' : (isDone ? 'move-token is-done' : 'move-token');
            return `<span class="${cls}">${name}</span>`;
        }).join('');

        const renderSlotRow = (slots) => slots.map((slot) => {
            const isSelected = this.selectedSlot === slot;
            const isActual = this.phase === 'revealed' && slot === actualSlot;
            let stateCls = '';

            if (this.phase === 'revealed') {
                if (isActual) stateCls = 'is-hit';
                else if (isSelected && !this.wasHit) stateCls = 'is-miss';
            } else if (isSelected) {
                stateCls = 'is-selected';
            }

            return `
                <button type="button" data-corner-slot="${slot}" ${this.phase !== 'predict' ? 'disabled' : ''} class="slot-btn ${stateCls}">
                    ${slot}
                </button>
            `;
        }).join('');

        const topSlots = CORNER_SLOT_NAMES.slice(0, 4);
        const bottomSlots = CORNER_SLOT_NAMES.slice(4, 8);

        let actionBarHtml = '';
        if (this.phase === 'predict') {
            const ready = Boolean(this.selectedSlot);
            actionBarHtml = `
                <button id="btn-c1-verify" type="button" ${ready ? '' : 'disabled'}
                    class="${ready ? 'btn-primary' : 'btn-ghost'}" style="flex:1;height:40px;">
                    ${ready ? `${Icons.play(12)} Verify ${this.selectedSlot}` : 'Select predicted landing slot (or tap 3D corner)'}
                </button>
            `;
        } else if (this.phase === 'animating') {
            actionBarHtml = `
                <div class="seq-box" style="flex:1;padding:10px;text-align:center;font-size:12px;font-weight:600;color:var(--text-secondary);">
                    Tracking highlighted F2L corner through cross...
                </div>
            `;
        } else {
            actionBarHtml = `
                <button id="btn-c1-replay" type="button" class="util-btn" style="padding:0 14px;">
                    ${Icons.reset(14)} Replay
                </button>
                <button id="btn-c1-next" type="button" class="util-btn-next" style="flex:1;">
                    <span>${this.wasHit ? 'Hit · Next Lookahead' : `Landed ${actualSlot} · Next`}</span>
                    ${Icons.arrowRight(14)}
                </button>
            `;
        }

        this.panelEl.innerHTML = `
            <div class="col-gap" style="gap:10px;">
                <div class="lookahead-banner">
                    <div class="row-gap" style="gap:7px;">
                        <span class="color-pip" style="width:9px;height:9px;border-radius:3px;background:#fbbf24;box-shadow:0 0 8px rgba(251,191,36,0.7);"></span>
                        <span style="font-size:12px;font-weight:600;color:var(--text-secondary);">Start <strong class="mono" style="color:var(--text-primary);">${startSlot}</strong></span>
                    </div>
                    <div class="row-gap" style="gap:5px;flex-wrap:wrap;">
                        <span class="text-muted" style="font-size:10px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;">Cross</span>
                        ${moveChipsHtml}
                    </div>
                </div>

                <div class="col-gap" style="gap:6px;">
                    <div class="slot-grid-4">${renderSlotRow(topSlots)}</div>
                    <div class="slot-grid-4">${renderSlotRow(bottomSlots)}</div>
                </div>

                <div class="row-gap" style="padding-top:2px;">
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
                window.dispatchEvent(new CustomEvent('crosscraft:next-puzzle'));
            });
        }
    }
}
