# CrossCraft 3D — CFOP Cross Trainer

Interactive mobile-first 3D CFOP Cross trainer built with Three.js, Tone.js, Tailwind CSS, and an exact in-browser multi-mode BFS cross solver. Designed to train the **cognitive bottlenecks** of the CFOP Cross rather than trial-and-error tapping.

## Training Modes (v2)

1. **🧠 Plan & Submit (Flagship)** — Inspect the frozen scrambled cube, pick your Front color, queue your full cross sequence, and tap **Submit** to watch it execute. Includes a **2 / 3 / 4 Progressive Edges** selector and toggleable **💡 Guided Hints**.
2. **⏱️ WCA 15s Blind** — Real 15-second competition inspection clock with **8s & 12s** visual + audio warnings. Stickers go dark on Ready or at 0s so you enter your memorized cross blind and reveal the result.
3. **🎨 Color Order & Relative Cross** — Two drills in one:
   - **Hidden Centers (3D):** Side centers are blank gray; build the cross in pure relative color order (`G-O-B-R` etc.) and reveal centers on submit.
   - **Color Reflex (10-Round Flash):** Rapid-fire color-scheme quiz measuring accuracy and reaction speed (`ms`).
4. **🌈 Best Cross Scout (Dual / Full CN)** — Real 20-move full-cube scrambles evaluated optimally across all 6 cross colors. Spot the shortest cross color and optionally jump straight into a **Bonus Plan & Solve** round on the winning color.
5. **👀 Cross + 1 Tracker (Lookahead)** — Highlights a neon F2L corner alongside the cross solution; predict which corner slot (`UFL`–`DFR`, or tap directly on the 3D cube) it lands in before the cross animates.

Plus:
- **📅 Daily Ranked Run** — Deterministic 5-puzzle daily ladder (`4 → 5 → 5 → 6 → 7` optimal moves) in Plan & Submit or WCA 15s Blind format.
- **📊 CFOP Cross Skill Profile** — Tracks all 5 cognitive skill metrics locally (structured for Phase 2 Supabase cloud sync & leaderboards).

## Local Development & Tests

No build step is required (uses native ES modules so it deploys directly from root on GitHub Pages):

```bash
# Run solver & math unit tests (Node 22+)
node --test tests/solver.test.mjs

# Serve locally
python3 -m http.server 8080
```
