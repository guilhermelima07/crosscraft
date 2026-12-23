// =========================================================================
// GAN SMART CUBE WEB BLUETOOTH SERVICE (Gen2 / Gen3 / Gen4)
// Uses `gan-web-bluetooth` lazily loaded via ESM CDN on user click.
// Maps GAN hardware moves (White-Top / Green-Front) into CrossCraft's
// active canonical cross-color frame cleanly.
// =========================================================================

import { CROSS_SCHEMES, FACES, MOVE_NAME_TO_ID } from './constants.js';

const MAC_STORAGE_KEY = 'crosscraft_ble_macs_v1';

// GAN hardware core defines U=white, D=yellow, F=green, B=blue, R=red, L=orange
// which is identical to CROSS_SCHEMES.yellow.
// Map a GAN face letter ('U','D','R','L','F','B') into CrossCraft's canonical face
// for `activeCrossColor` (a proper rigid 3D rotation, so CW/CCW is preserved!).
export function ganFaceToCanonical(ganFace, activeCrossColor = 'white') {
    const ganColor = CROSS_SCHEMES.yellow[ganFace];
    if (!ganColor) return ganFace;
    const targetScheme = CROSS_SCHEMES[activeCrossColor] || CROSS_SCHEMES.white;
    for (let i = 0; i < FACES.length; i++) {
        const f = FACES[i];
        if (targetScheme[f] === ganColor) return f;
    }
    return ganFace;
}

// Convert a GAN move string (e.g. "R'", "U", "F2") into CrossCraft canonical moveId
export function ganMoveToCanonicalId(ganMoveStr, activeCrossColor = 'white') {
    if (!ganMoveStr || typeof ganMoveStr !== 'string') return null;
    const trimmed = ganMoveStr.trim();
    const face = trimmed[0];
    const suffix = trimmed.slice(1);
    const canonFace = ganFaceToCanonical(face, activeCrossColor);
    const id = MOVE_NAME_TO_ID[canonFace + suffix];
    return typeof id === 'number' ? id : null;
}

function loadSavedMacs() {
    try {
        return JSON.parse(localStorage.getItem(MAC_STORAGE_KEY) || '{}') || {};
    } catch (_) {
        return {};
    }
}

function saveMac(deviceName, mac) {
    try {
        const all = loadSavedMacs();
        all[deviceName] = mac;
        localStorage.setItem(MAC_STORAGE_KEY, JSON.stringify(all));
    } catch (_) {}
}

export const SmartCube = {
    conn: null,
    sub: null,
    connected: false,
    connecting: false,
    deviceName: '',
    batteryLevel: null,
    listeners: {
        status: new Set(),
        move: new Set(),
        battery: new Set()
    },

    isSupported() {
        return typeof navigator !== 'undefined' && Boolean(navigator.bluetooth);
    },

    on(event, fn) {
        if (this.listeners[event]) this.listeners[event].add(fn);
        return () => this.listeners[event] && this.listeners[event].delete(fn);
    },

    emit(event, payload) {
        if (!this.listeners[event]) return;
        this.listeners[event].forEach((fn) => {
            try { fn(payload); } catch (_) {}
        });
    },

    getStatus() {
        return {
            supported: this.isSupported(),
            connected: this.connected,
            connecting: this.connecting,
            deviceName: this.deviceName,
            batteryLevel: this.batteryLevel
        };
    },

    async connect(requestMacPrompt) {
        if (!this.isSupported()) {
            throw new Error('Web Bluetooth is not available in this browser. Use Chrome or Edge on Desktop (or Bluefy on iPadOS).');
        }
        if (this.connecting) return;

        this.connecting = true;
        this.emit('status', this.getStatus());

        try {
            const mod = await import('https://esm.sh/gan-web-bluetooth');
            const connectGanCube = mod.connectGanCube;
            if (typeof connectGanCube !== 'function') {
                throw new Error('Failed to load GAN Web Bluetooth driver.');
            }

            const macProvider = async (device, isFallbackCall) => {
                if (!isFallbackCall) return null;
                const saved = loadSavedMacs();
                const name = device && device.name ? device.name : 'GAN Cube';
                if (saved[name]) return saved[name];
                if (typeof requestMacPrompt === 'function') {
                    const entered = await requestMacPrompt(name);
                    if (entered) {
                        saveMac(name, entered.trim());
                        return entered.trim();
                    }
                }
                return null;
            };

            const conn = await connectGanCube(macProvider);
            this.conn = conn;
            this.connected = true;
            this.connecting = false;
            this.deviceName = conn.deviceName || 'GAN Smart Cube';
            this.batteryLevel = null;

            this.sub = conn.events$.subscribe((evt) => {
                if (!evt) return;
                if (evt.type === 'MOVE' && evt.move) {
                    this.emit('move', {
                        ganMove: evt.move,
                        timestamp: evt.timestamp || performance.now()
                    });
                } else if (evt.type === 'BATTERY' && typeof evt.batteryLevel === 'number') {
                    this.batteryLevel = evt.batteryLevel;
                    this.emit('battery', evt.batteryLevel);
                    this.emit('status', this.getStatus());
                } else if (evt.type === 'DISCONNECT') {
                    this.handleDisconnected();
                }
            });

            // Request initial battery level cleanly
            try {
                await conn.sendCubeCommand({ type: 'REQUEST_BATTERY' });
            } catch (_) {}

            this.emit('status', this.getStatus());
            return this.getStatus();
        } catch (err) {
            this.connecting = false;
            this.connected = false;
            this.emit('status', this.getStatus());
            throw err;
        }
    },

    async disconnect() {
        try {
            if (this.sub) {
                this.sub.unsubscribe();
                this.sub = null;
            }
            if (this.conn) {
                await this.conn.disconnect();
            }
        } catch (_) {}
        this.handleDisconnected();
    },

    handleDisconnected() {
        this.conn = null;
        this.sub = null;
        this.connected = false;
        this.connecting = false;
        this.deviceName = '';
        this.batteryLevel = null;
        this.emit('status', this.getStatus());
    }
};
