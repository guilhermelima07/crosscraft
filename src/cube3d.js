// =========================================================================
// INTERACTIVE 3D SPEEDCUBE ENGINE (Three.js r128)
// Supports:
//  - Progressive active edges (2 / 3 / 4 edges)
//  - Hidden side centers (Relative Cross mode)
//  - Blindfold sticker hiding (WCA 15s Blind)
//  - Full 6-color mode (Best Cross Scout)
//  - Neon F2L corner glow & 3D slot markers (Cross + 1 Tracker)
//  - Orbit, pinch-to-zoom, Peek D, optional swipe-to-turn
// =========================================================================

import {
    COLOR_HEX,
    COLOR_CSS,
    CROSS_SCHEMES,
    FACE_DEF,
    MOVES,
    rotateIntVec,
    viewFaceToCanonical,
    canonicalFaceToView
} from './constants.js';

function getCrossEdgeIndex(x, y, z) {
    if (y !== -1) return -1;
    if (x === 0 && z === 1) return 0;   // DF
    if (x === 1 && z === 0) return 1;   // DR
    if (x === 0 && z === -1) return 2;  // DB
    if (x === -1 && z === 0) return 3;  // DL
    return -1;
}

export const Cube3D = {
    scene: null,
    camera: null,
    renderer: null,
    container: null,
    canvas: null,
    cubeRoot: null,
    pivotGroup: null,
    hoverGroup: null,
    slotMarkerGroup: null,

    cubies: [],
    raycastTargets: [],
    raycaster: null,
    centerTextures: {},
    callbacks: {},

    // Camera spherical orbit & zoom state (zoomed out comfortably by default)
    defaultTheta: 0.62,
    defaultPhi: 1.12,
    theta: 0.62,
    phi: 1.12,
    targetTheta: 0.62,
    targetPhi: 1.12,

    camZoom: 1.0,
    targetZoom: 1.0,
    minZoom: 0.62,
    maxZoom: 1.65,
    peekingBottom: false,

    // Animation queue
    moveQueue: [],
    activeAnim: null,

    // Visual flags
    crossColor: 'white',
    yRot: 0,
    focusMode: true,
    showLabels: true,
    blindHidden: false,
    hiddenSideCenters: false,
    activeEdgeCount: 4,
    swipeToTurn: false,

    // Cross + 1 Lookahead visual state
    neonCornerHomePos: null,   // e.g. [1, -1, 1] or null
    neonHaloMesh: null,
    predictedSlotPos: null,    // Canonical [x,y,z]
    actualSlotPos: null,       // Canonical [x,y,z]
    allowCornerTap: false,

    // Pointer / Touch Gesture State
    pointers: new Map(),
    pinchStartDist: 0,
    pinchStartZoom: 1.0,
    dragMode: 'none',
    dragStartX: 0,
    dragStartY: 0,
    lastDragX: 0,
    lastDragY: 0,
    swipeHit: null,
    pointerMovedDist: 0,

    init(containerEl, canvasEl, callbacks = {}) {
        const THREE = globalThis.THREE;
        if (!THREE) {
            throw new Error('3D engine (Three.js) failed to load. Please check your connection.');
        }

        this.container = containerEl;
        this.canvas = canvasEl;
        this.callbacks = callbacks;
        this.raycaster = new THREE.Raycaster();

        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);

        this.renderer = new THREE.WebGLRenderer({
            canvas: canvasEl,
            antialias: true,
            alpha: true,
            powerPreference: 'high-performance'
        });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

        // Studio 3-point lighting for crisp speedcube sheen
        const ambient = new THREE.AmbientLight(0xffffff, 0.74);
        this.scene.add(ambient);

        const keyLight = new THREE.DirectionalLight(0xffffff, 0.68);
        keyLight.position.set(6, 10, 8);
        this.scene.add(keyLight);

        const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.34);
        fillLight.position.set(-8, -4, 6);
        this.scene.add(fillLight);

        const rimLight = new THREE.DirectionalLight(0xe2e8f0, 0.25);
        rimLight.position.set(0, 6, -9);
        this.scene.add(rimLight);

        this.cubeRoot = new THREE.Group();
        this.scene.add(this.cubeRoot);

        this.pivotGroup = new THREE.Group();
        this.cubeRoot.add(this.pivotGroup);

        this.hoverGroup = new THREE.Group();
        this.cubeRoot.add(this.hoverGroup);

        this.slotMarkerGroup = new THREE.Group();
        this.cubeRoot.add(this.slotMarkerGroup);

        this.buildCubies();
        this.setupResizeObserver();
        this.setupPointerControls();
        this.updateCameraPosition(true);
        this.startLoop();
    },

    // Painted center sticker texture with U/D/R/L/F/B letter (or neutral gray for hidden/blind centers)
    getCenterLabelTexture(colorKey, letter) {
        const THREE = globalThis.THREE;
        const key = `${colorKey}_${letter}`;
        if (this.centerTextures[key]) return this.centerTextures[key];

        const size = 256;
        const cvs = document.createElement('canvas');
        cvs.width = size;
        cvs.height = size;
        const ctx = cvs.getContext('2d');

        const bg = colorKey === 'hidden'
            ? '#334155'
            : (colorKey === 'blind' ? '#1e293b' : (COLOR_CSS[colorKey] || '#1e293b'));
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, size, size);

        // Subtle specular sheen
        const grad = ctx.createLinearGradient(0, 0, 0, size);
        grad.addColorStop(0, 'rgba(255,255,255,0.16)');
        grad.addColorStop(0.5, 'rgba(255,255,255,0)');
        grad.addColorStop(1, 'rgba(0,0,0,0.14)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, size, size);

        const isLight = (colorKey === 'white' || colorKey === 'yellow');
        ctx.fillStyle = colorKey === 'hidden' || colorKey === 'blind'
            ? '#94a3b8'
            : (isLight ? '#0f172a' : '#ffffff');
        ctx.font = '800 132px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(letter, size / 2, size / 2 + 6);

        const tex = new THREE.CanvasTexture(cvs);
        tex.anisotropy = 4;
        this.centerTextures[key] = tex;
        return tex;
    },

    buildCubies() {
        const THREE = globalThis.THREE;
        this.cubies.forEach((c) => this.cubeRoot.remove(c.group));
        this.cubies = [];
        this.raycastTargets = [];

        const bodyGeo = new THREE.BoxGeometry(0.94, 0.94, 0.94);
        const bodyMat = new THREE.MeshStandardMaterial({
            color: COLOR_HEX.plastic,
            roughness: 0.35,
            metalness: 0.15
        });

        const stickerGeo = new THREE.PlaneGeometry(0.80, 0.80);

        const faceSpecs = [
            { face: 'U', cond: (x, y, z) => y ===  1, pos: [ 0,  0.476,  0], rot: [-Math.PI / 2, 0, 0] },
            { face: 'D', cond: (x, y, z) => y === -1, pos: [ 0, -0.476,  0], rot: [ Math.PI / 2, 0, 0] },
            { face: 'R', cond: (x, y, z) => x ===  1, pos: [ 0.476,  0,  0], rot: [0,  Math.PI / 2, 0] },
            { face: 'L', cond: (x, y, z) => x === -1, pos: [-0.476,  0,  0], rot: [0, -Math.PI / 2, 0] },
            { face: 'F', cond: (x, y, z) => z ===  1, pos: [ 0,  0,  0.476], rot: [0, 0, 0] },
            { face: 'B', cond: (x, y, z) => z === -1, pos: [ 0,  0, -0.476], rot: [0, Math.PI, 0] }
        ];

        for (let x = -1; x <= 1; x++) {
            for (let y = -1; y <= 1; y++) {
                for (let z = -1; z <= 1; z++) {
                    const group = new THREE.Group();
                    group.position.set(x, y, z);

                    const body = new THREE.Mesh(bodyGeo, bodyMat);
                    group.add(body);

                    const nonZeroCount = (x !== 0 ? 1 : 0) + (y !== 0 ? 1 : 0) + (z !== 0 ? 1 : 0);
                    const isCenter = nonZeroCount === 1;
                    const isCorner = nonZeroCount === 3;
                    const crossEdgeIdx = getCrossEdgeIndex(x, y, z);
                    const isCrossEdge = crossEdgeIdx >= 0;

                    const stickers = [];
                    faceSpecs.forEach((spec) => {
                        if (spec.cond(x, y, z)) {
                            const mat = new THREE.MeshStandardMaterial({
                                color: 0xffffff,
                                roughness: 0.28,
                                metalness: 0.04
                            });
                            const mesh = new THREE.Mesh(stickerGeo, mat);
                            mesh.position.set(...spec.pos);
                            mesh.rotation.set(...spec.rot);
                            group.add(mesh);

                            const stickerObj = {
                                mesh,
                                mat,
                                origFace: spec.face,
                                localNormal: new THREE.Vector3(...FACE_DEF[spec.face].normal),
                                cubieRef: null
                            };
                            stickers.push(stickerObj);
                            mesh.userData.stickerObj = stickerObj;
                            this.raycastTargets.push(mesh);
                        }
                    });

                    const cubie = {
                        group,
                        homePos: [x, y, z],
                        pos: [x, y, z],
                        isCenter,
                        isCorner,
                        isCrossEdge,
                        crossEdgeIdx,
                        centerFace: isCenter ? stickers[0].origFace : null,
                        stickers
                    };
                    stickers.forEach((s) => { s.cubieRef = cubie; });

                    this.cubeRoot.add(group);
                    this.cubies.push(cubie);
                }
            }
        }

        this.refreshColors();
    },

    resetSolved() {
        this.moveQueue = [];
        if (this.activeAnim) {
            this.finishActiveAnim(true);
        }
        this.cubies.forEach((c) => {
            c.pos = [...c.homePos];
            c.group.position.set(c.homePos[0], c.homePos[1], c.homePos[2]);
            c.group.rotation.set(0, 0, 0);
            c.group.quaternion.identity();
        });
        this.refreshColors();
    },

    isSamePos(a, b) {
        return Boolean(a && b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2]);
    },

    setNeonCorner(homePos) {
        const THREE = globalThis.THREE;
        // Remove previous halo
        if (this.neonHaloMesh && this.neonHaloMesh.parent) {
            this.neonHaloMesh.parent.remove(this.neonHaloMesh);
            if (this.neonHaloMesh.geometry) this.neonHaloMesh.geometry.dispose();
            if (this.neonHaloMesh.material) this.neonHaloMesh.material.dispose();
            this.neonHaloMesh = null;
        }

        this.neonCornerHomePos = homePos ? [...homePos] : null;
        if (this.neonCornerHomePos) {
            const target = this.cubies.find((c) => this.isSamePos(c.homePos, this.neonCornerHomePos));
            if (target) {
                const edgesGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.06, 1.06, 1.06));
                const lineMat = new THREE.LineBasicMaterial({ color: 0xe879f9 });
                const halo = new THREE.LineSegments(edgesGeo, lineMat);
                target.group.add(halo);
                this.neonHaloMesh = halo;
            }
        }
        this.refreshColors();
    },

    setSlotMarkers(predictedCanonPos, actualCanonPos) {
        const THREE = globalThis.THREE;
        this.predictedSlotPos = predictedCanonPos ? [...predictedCanonPos] : null;
        this.actualSlotPos = actualCanonPos ? [...actualCanonPos] : null;

        while (this.slotMarkerGroup.children.length > 0) {
            const ch = this.slotMarkerGroup.children.pop();
            if (ch.geometry) ch.geometry.dispose();
            if (ch.material) ch.material.dispose();
        }

        const addMarker = (pos, colorHex, scale) => {
            const boxGeo = new THREE.BoxGeometry(scale, scale, scale);
            const mat = new THREE.MeshBasicMaterial({
                color: colorHex,
                transparent: true,
                opacity: 0.28,
                depthWrite: false
            });
            const mesh = new THREE.Mesh(boxGeo, mat);
            mesh.position.set(pos[0], pos[1], pos[2]);
            this.slotMarkerGroup.add(mesh);

            const wireGeo = new THREE.EdgesGeometry(boxGeo);
            const wireMat = new THREE.LineBasicMaterial({ color: colorHex });
            const wire = new THREE.LineSegments(wireGeo, wireMat);
            wire.position.set(pos[0], pos[1], pos[2]);
            this.slotMarkerGroup.add(wire);
        };

        if (this.predictedSlotPos) {
            const isMatch = this.actualSlotPos && this.isSamePos(this.predictedSlotPos, this.actualSlotPos);
            addMarker(this.predictedSlotPos, isMatch ? 0x10b981 : 0x38bdf8, 1.12);
        }
        if (this.actualSlotPos && !this.isSamePos(this.predictedSlotPos, this.actualSlotPos)) {
            addMarker(this.actualSlotPos, 0x10b981, 1.16);
        }
    },

    refreshColors() {
        const scheme = CROSS_SCHEMES[this.crossColor] || CROSS_SCHEMES.white;
        this.cubies.forEach((c) => {
            const isActiveCrossEdge = c.isCrossEdge && c.crossEdgeIdx < this.activeEdgeCount;
            const isNeonTarget = this.isSamePos(c.homePos, this.neonCornerHomePos);
            const visibleInFocus = c.isCenter || isActiveCrossEdge || isNeonTarget || !this.focusMode;
            const isSideCenter = c.isCenter && c.centerFace !== 'U' && c.centerFace !== 'D';

            c.stickers.forEach((s) => {
                const colorName = scheme[s.origFace];

                if (this.blindHidden && !c.isCenter) {
                    s.mat.map = null;
                    s.mat.color.setHex(COLOR_HEX.blind);
                    s.mat.emissive.setHex(0x000000);
                } else if (this.blindHidden && c.isCenter) {
                    // Keep dark neutral face letters during blind entry so orientation stays unambiguous
                    const viewLetter = canonicalFaceToView(s.origFace, this.yRot);
                    s.mat.map = this.showLabels ? this.getCenterLabelTexture('blind', viewLetter) : null;
                    s.mat.color.setHex(this.showLabels ? 0xffffff : COLOR_HEX.blind);
                    s.mat.emissive.setHex(0x000000);
                } else if (this.hiddenSideCenters && isSideCenter) {
                    // Relative Cross (Hidden Centers): blank gray side centers!
                    const viewLetter = canonicalFaceToView(s.origFace, this.yRot);
                    s.mat.map = this.showLabels ? this.getCenterLabelTexture('hidden', viewLetter) : null;
                    s.mat.color.setHex(this.showLabels ? 0xffffff : COLOR_HEX.hidden);
                    s.mat.emissive.setHex(0x000000);
                } else if (c.isCenter && this.showLabels) {
                    const viewLetter = canonicalFaceToView(s.origFace, this.yRot);
                    s.mat.map = this.getCenterLabelTexture(colorName, viewLetter);
                    s.mat.color.setHex(0xffffff);
                    s.mat.emissive.setHex(0x000000);
                } else if (isNeonTarget) {
                    // Neon F2L corner stands out vividly even in focus mode!
                    s.mat.map = null;
                    s.mat.color.setHex(COLOR_HEX[colorName]);
                    s.mat.emissive.setHex(0x701a75);
                    s.mat.emissiveIntensity = 0.65;
                } else if (visibleInFocus) {
                    s.mat.map = null;
                    s.mat.color.setHex(COLOR_HEX[colorName]);
                    s.mat.emissive.setHex(0x000000);
                } else {
                    s.mat.map = null;
                    s.mat.color.setHex(COLOR_HEX.dark);
                    s.mat.emissive.setHex(0x000000);
                }
                s.mat.needsUpdate = true;
            });
        });
    },

    applyMoveInstant(mId) {
        const THREE = globalThis.THREE;
        const move = MOVES[mId];
        const axisIdx = move.axis === 'x' ? 0 : (move.axis === 'y' ? 1 : 2);
        const axisVec = move.axis === 'x'
            ? new THREE.Vector3(1, 0, 0)
            : (move.axis === 'y' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1));
        const angle = move.axisSteps * (Math.PI / 2);
        const rotQuat = new THREE.Quaternion().setFromAxisAngle(axisVec, angle);

        this.cubies.forEach((c) => {
            if (c.pos[axisIdx] === move.layer) {
                c.pos = rotateIntVec(c.pos, move.axis, move.axisSteps);
                c.group.position.set(c.pos[0], c.pos[1], c.pos[2]);
                c.group.quaternion.premultiply(rotQuat);
            }
        });
    },

    animateMove(mId, durationMs, onComplete) {
        this.moveQueue.push({
            mId,
            duration: durationMs || 145,
            onComplete: onComplete || null
        });
    },

    startNextAnim() {
        if (this.activeAnim || this.moveQueue.length === 0) return;
        const item = this.moveQueue.shift();
        const move = MOVES[item.mId];
        const axisIdx = move.axis === 'x' ? 0 : (move.axis === 'y' ? 1 : 2);

        const affected = this.cubies.filter((c) => c.pos[axisIdx] === move.layer);
        this.pivotGroup.position.set(0, 0, 0);
        this.pivotGroup.rotation.set(0, 0, 0);
        this.pivotGroup.quaternion.identity();

        affected.forEach((c) => this.pivotGroup.attach(c.group));

        this.activeAnim = {
            move,
            affected,
            startTime: performance.now(),
            duration: item.duration,
            targetAngle: move.axisSteps * (Math.PI / 2),
            onComplete: item.onComplete
        };
    },

    finishActiveAnim(skipCallback) {
        const THREE = globalThis.THREE;
        const anim = this.activeAnim;
        if (!anim) return;

        this.pivotGroup.rotation[anim.move.axis] = anim.targetAngle;
        this.pivotGroup.updateMatrixWorld(true);

        anim.affected.forEach((c) => {
            this.cubeRoot.attach(c.group);
            c.pos = rotateIntVec(c.pos, anim.move.axis, anim.move.axisSteps);
            c.group.position.set(c.pos[0], c.pos[1], c.pos[2]);
            const m = new THREE.Matrix4().makeRotationFromQuaternion(c.group.quaternion);
            const e = m.elements;
            for (let i = 0; i < 16; i++) {
                e[i] = Math.abs(e[i]) < 0.1 ? 0 : Math.sign(e[i]);
            }
            c.group.quaternion.setFromRotationMatrix(m);
        });

        this.pivotGroup.rotation.set(0, 0, 0);
        this.activeAnim = null;

        if (!skipCallback && anim.onComplete) {
            anim.onComplete();
        }
    },

    highlightFace(viewFace, hexColor) {
        const THREE = globalThis.THREE;
        while (this.hoverGroup.children.length > 0) {
            const ch = this.hoverGroup.children.pop();
            if (ch.geometry) ch.geometry.dispose();
            if (ch.material) ch.material.dispose();
        }
        if (!viewFace) return;
        const canonFace = viewFaceToCanonical(viewFace, this.yRot);
        if (!FACE_DEF[canonFace]) return;

        const def = FACE_DEF[canonFace];
        const geo = new THREE.BoxGeometry(
            def.axis === 'x' ? 1.04 : 3.06,
            def.axis === 'y' ? 1.04 : 3.06,
            def.axis === 'z' ? 1.04 : 3.06
        );
        const mat = new THREE.MeshBasicMaterial({
            color: hexColor || 0x38bdf8,
            transparent: true,
            opacity: 0.22,
            depthWrite: false
        });
        const box = new THREE.Mesh(geo, mat);
        box.position.set(
            def.axis === 'x' ? def.layer : 0,
            def.axis === 'y' ? def.layer : 0,
            def.axis === 'z' ? def.layer : 0
        );
        this.hoverGroup.add(box);
    },

    getBottomFaceColors() {
        const THREE = globalThis.THREE;
        const scheme = CROSS_SCHEMES[this.crossColor] || CROSS_SCHEMES.white;
        const downVec = new THREE.Vector3(0, -1, 0);
        const grid = {};

        this.cubies.forEach((c) => {
            if (c.pos[1] !== -1) return;
            let bottomSticker = null;
            let bestDot = -2;
            for (let i = 0; i < c.stickers.length; i++) {
                const s = c.stickers[i];
                const worldNorm = s.localNormal.clone().applyQuaternion(c.group.quaternion);
                const dot = worldNorm.dot(downVec);
                if (dot > bestDot) {
                    bestDot = dot;
                    bottomSticker = s;
                }
            }
            if (bottomSticker) {
                const colorName = scheme[bottomSticker.origFace];
                const isActiveCrossEdge = c.isCrossEdge && c.crossEdgeIdx < this.activeEdgeCount;
                const isSolvedPos = (
                    isActiveCrossEdge &&
                    c.pos[0] === c.homePos[0] &&
                    c.pos[1] === c.homePos[1] &&
                    c.pos[2] === c.homePos[2] &&
                    bottomSticker.origFace === 'D'
                );
                grid[`${c.pos[0]},${c.pos[2]}`] = {
                    colorName,
                    isCenter: c.isCenter,
                    isCrossEdge: isActiveCrossEdge,
                    isSolved: isSolvedPos,
                    isNeonTarget: this.isSamePos(c.homePos, this.neonCornerHomePos)
                };
            }
        });
        return grid;
    },

    getBaseDistance() {
        const w = this.container ? this.container.clientWidth : 375;
        const h = this.container ? this.container.clientHeight : 400;
        const aspect = w / Math.max(h, 1);
        return aspect < 0.88 ? 8.6 : (aspect < 1.15 ? 8.1 : 7.8);
    },

    zoomBy(delta) {
        this.targetZoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.targetZoom + delta));
    },

    setViewRotation(yRot, instant) {
        this.yRot = yRot;
        const desired = this.defaultTheta + yRot * (Math.PI / 2);
        let diff = desired - this.targetTheta;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.targetTheta += diff;
        this.targetPhi = this.defaultPhi;
        this.peekingBottom = false;
        if (instant) {
            this.theta = this.targetTheta;
            this.phi = this.targetPhi;
        }
        this.refreshColors();
    },

    resetCamera() {
        const desired = this.defaultTheta + this.yRot * (Math.PI / 2);
        let diff = desired - this.targetTheta;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.targetTheta += diff;
        this.targetPhi = this.defaultPhi;
        this.targetZoom = 1.0;
        this.peekingBottom = false;
    },

    setPeekBottom(active) {
        this.peekingBottom = active;
    },

    updateCameraPosition(instant) {
        const goalPhi = this.peekingBottom ? 2.65 : this.targetPhi;
        const goalTheta = this.targetTheta;
        const lerp = instant ? 1.0 : 0.16;

        this.theta += (goalTheta - this.theta) * lerp;
        this.phi += (goalPhi - this.phi) * lerp;
        this.camZoom += (this.targetZoom - this.camZoom) * lerp;

        const dist = this.getBaseDistance() * this.camZoom;
        const sinPhi = Math.sin(this.phi);
        this.camera.position.set(
            dist * sinPhi * Math.sin(this.theta),
            dist * Math.cos(this.phi),
            dist * sinPhi * Math.cos(this.theta)
        );
        this.camera.lookAt(0, 0, 0);
    },

    setupResizeObserver() {
        const handleResize = () => {
            if (!this.container || !this.renderer || !this.camera) return;
            const w = Math.max(this.container.clientWidth, 1);
            const h = Math.max(this.container.clientHeight, 1);
            this.camera.aspect = w / h;
            this.camera.updateProjectionMatrix();
            this.renderer.setSize(w, h, false);
            this.updateCameraPosition(true);
        };

        handleResize();
        window.addEventListener('resize', handleResize);
        if (typeof ResizeObserver !== 'undefined') {
            const ro = new ResizeObserver(handleResize);
            ro.observe(this.container);
        }
    },

    pickSticker(clientX, clientY) {
        const THREE = globalThis.THREE;
        const rect = this.canvas.getBoundingClientRect();
        const ndc = new THREE.Vector2(
            ((clientX - rect.left) / rect.width) * 2 - 1,
            -((clientY - rect.top) / rect.height) * 2 + 1
        );
        this.raycaster.setFromCamera(ndc, this.camera);
        const hits = this.raycaster.intersectObjects(this.raycastTargets, false);
        if (hits.length === 0) return null;

        const hit = hits[0];
        const stickerObj = hit.object.userData.stickerObj;
        if (!stickerObj) return null;

        const worldNormal = stickerObj.localNormal.clone()
            .applyQuaternion(stickerObj.cubieRef.group.quaternion);
        const nx = Math.round(worldNormal.x);
        const ny = Math.round(worldNormal.y);
        const nz = Math.round(worldNormal.z);

        return {
            cubie: stickerObj.cubieRef,
            normal: new THREE.Vector3(nx, ny, nz),
            worldPoint: hit.point.clone()
        };
    },

    resolveSwipeMove(hit, dx, dy) {
        const THREE = globalThis.THREE;
        const N = hit.normal;
        let T1, T2;
        if (Math.abs(N.x) > 0.5) {
            T1 = new THREE.Vector3(0, 1, 0);
            T2 = new THREE.Vector3(0, 0, 1);
        } else if (Math.abs(N.y) > 0.5) {
            T1 = new THREE.Vector3(1, 0, 0);
            T2 = new THREE.Vector3(0, 0, 1);
        } else {
            T1 = new THREE.Vector3(1, 0, 0);
            T2 = new THREE.Vector3(0, 1, 0);
        }

        const rect = this.canvas.getBoundingClientRect();
        const project2D = (pt) => {
            const v = pt.clone().project(this.camera);
            return {
                x: (v.x * 0.5 + 0.5) * rect.width,
                y: (-v.y * 0.5 + 0.5) * rect.height
            };
        };

        const p0 = project2D(hit.worldPoint);
        const p1 = project2D(hit.worldPoint.clone().add(T1));
        const p2 = project2D(hit.worldPoint.clone().add(T2));

        const v1 = { x: p1.x - p0.x, y: p1.y - p0.y };
        const len1 = Math.hypot(v1.x, v1.y) || 1;
        v1.x /= len1; v1.y /= len1;

        const v2 = { x: p2.x - p0.x, y: p2.y - p0.y };
        const len2 = Math.hypot(v2.x, v2.y) || 1;
        v2.x /= len2; v2.y /= len2;

        const dragLen = Math.hypot(dx, dy) || 1;
        const ux = dx / dragLen;
        const uy = dy / dragLen;

        const dot1 = ux * v1.x + uy * v1.y;
        const dot2 = ux * v2.x + uy * v2.y;

        const swipeDir = Math.abs(dot1) >= Math.abs(dot2)
            ? T1.clone().multiplyScalar(dot1 >= 0 ? 1 : -1)
            : T2.clone().multiplyScalar(dot2 >= 0 ? 1 : -1);

        const rotAxis = new THREE.Vector3().crossVectors(N, swipeDir);
        const ax = Math.round(rotAxis.x);
        const ay = Math.round(rotAxis.y);
        const az = Math.round(rotAxis.z);

        let axisName, positiveSteps, layerCoord;
        if (ax !== 0) {
            axisName = 'x';
            positiveSteps = ax;
            layerCoord = hit.cubie.pos[0];
        } else if (ay !== 0) {
            axisName = 'y';
            positiveSteps = ay;
            layerCoord = hit.cubie.pos[1];
        } else if (az !== 0) {
            axisName = 'z';
            positiveSteps = az;
            layerCoord = hit.cubie.pos[2];
        } else {
            return null;
        }

        if (layerCoord === 0) return null;

        for (let i = 0; i < MOVES.length; i++) {
            const m = MOVES[i];
            if (m.axis === axisName && m.layer === layerCoord && m.axisSteps === positiveSteps) {
                return m.id;
            }
        }
        return null;
    },

    setupPointerControls() {
        const el = this.canvas;

        el.addEventListener('pointerdown', (e) => {
            el.setPointerCapture(e.pointerId);
            this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

            if (this.pointers.size === 2) {
                const pts = Array.from(this.pointers.values());
                this.pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
                this.pinchStartZoom = this.targetZoom;
                this.dragMode = 'pinch';
                this.swipeHit = null;
                return;
            }

            if (this.pointers.size === 1) {
                this.dragStartX = e.clientX;
                this.dragStartY = e.clientY;
                this.lastDragX = e.clientX;
                this.lastDragY = e.clientY;
                this.pointerMovedDist = 0;

                const isLocked = this.callbacks.isLockedForSwipe ? this.callbacks.isLockedForSwipe() : true;
                const hit = this.swipeToTurn && !isLocked ? this.pickSticker(e.clientX, e.clientY) : null;
                if (hit) {
                    this.swipeHit = hit;
                    this.dragMode = 'pending-swipe';
                } else {
                    this.swipeHit = null;
                    this.dragMode = 'orbit';
                }
            }
        });

        el.addEventListener('pointermove', (e) => {
            if (!this.pointers.has(e.pointerId)) return;
            this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

            if (this.pointers.size === 2 && this.dragMode === 'pinch') {
                const pts = Array.from(this.pointers.values());
                const curDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
                const scale = this.pinchStartDist / curDist;
                this.targetZoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.pinchStartZoom * scale));
                return;
            }

            this.pointerMovedDist = Math.max(
                this.pointerMovedDist,
                Math.hypot(e.clientX - this.dragStartX, e.clientY - this.dragStartY)
            );

            if (this.dragMode === 'pending-swipe' && this.swipeHit) {
                const dx = e.clientX - this.dragStartX;
                const dy = e.clientY - this.dragStartY;
                if (Math.hypot(dx, dy) >= 20) {
                    const moveId = this.resolveSwipeMove(this.swipeHit, dx, dy);
                    if (moveId !== null) {
                        this.dragMode = 'swiped';
                        this.swipeHit = null;
                        if (this.callbacks.onCanonicalSwipe) this.callbacks.onCanonicalSwipe(moveId);
                        if (this.callbacks.onGestureUsed) this.callbacks.onGestureUsed();
                    } else {
                        this.dragMode = 'orbit';
                        this.swipeHit = null;
                        this.lastDragX = e.clientX;
                        this.lastDragY = e.clientY;
                    }
                }
                return;
            }

            if (this.dragMode === 'orbit') {
                const dx = e.clientX - this.lastDragX;
                const dy = e.clientY - this.lastDragY;
                this.lastDragX = e.clientX;
                this.lastDragY = e.clientY;

                this.targetTheta -= dx * 0.0085;
                this.targetPhi = Math.max(0.28, Math.min(2.86, this.targetPhi - dy * 0.0085));
            }
        });

        const endPointer = (e) => {
            // Support tapping directly on a 3D corner in Cross + 1 Tracker mode
            if (this.pointers.size === 1 && this.pointerMovedDist < 10 && this.allowCornerTap && this.callbacks.onCornerTap) {
                const hit = this.pickSticker(e.clientX, e.clientY);
                if (hit && hit.cubie.isCorner) {
                    this.callbacks.onCornerTap([...hit.cubie.pos]);
                }
            }

            this.pointers.delete(e.pointerId);
            if (this.pointers.size === 0) {
                this.dragMode = 'none';
                this.swipeHit = null;
            } else if (this.pointers.size === 1) {
                const rem = Array.from(this.pointers.values())[0];
                this.lastDragX = rem.x;
                this.lastDragY = rem.y;
                this.dragMode = 'orbit';
            }
        };

        el.addEventListener('pointerup', endPointer);
        el.addEventListener('pointercancel', endPointer);

        el.addEventListener('wheel', (e) => {
            e.preventDefault();
            this.zoomBy(e.deltaY > 0 ? 0.08 : -0.08);
        }, { passive: false });
    },

    startLoop() {
        const tick = (now) => {
            requestAnimationFrame(tick);

            if (!this.activeAnim && this.moveQueue.length > 0) {
                this.startNextAnim();
            }

            if (this.activeAnim) {
                const anim = this.activeAnim;
                const elapsed = now - anim.startTime;
                const t = Math.min(1, elapsed / anim.duration);
                const eased = 1 - Math.pow(1 - t, 3);
                this.pivotGroup.rotation[anim.move.axis] = anim.targetAngle * eased;
                if (t >= 1) {
                    this.finishActiveAnim(false);
                }
            }

            // Gentle neon pulse on Cross+1 halo
            if (this.neonHaloMesh) {
                const pulse = 1.0 + 0.035 * Math.sin(now * 0.007);
                this.neonHaloMesh.scale.set(pulse, pulse, pulse);
            }

            this.updateCameraPosition(false);
            this.renderer.render(this.scene, this.camera);
        };
        requestAnimationFrame(tick);
    }
};
