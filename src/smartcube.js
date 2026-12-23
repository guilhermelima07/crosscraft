// =========================================================================
// GAN SMART CUBE WEB BLUETOOTH SERVICE (Gen2 / Gen3 / Gen4)
// Preloads `gan-web-bluetooth` in the background so `navigator.bluetooth.requestDevice()`
// executes synchronously inside the user's click gesture in Chrome/Edge!
// =========================================================================

import { CROSS_SCHEMES, FACES, MOVE_NAME_TO_ID } from './constants.js';

const MAC_STORAGE_KEY = 'crosscraft_ble_macs_v1';
const DRIVER_URL = 'https://esm.sh/gan-web-bluetooth@3.0.2';

// GAN hardware core defines U=white, D=yellow, F=green, B=blue, R=red, L=orange
// which is identical to CROSS_SCHEMES.yellow.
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
    driverReady: false,
    driverLoading: false,
    _connectGanCube: null,
    _preloadPromise: null,
    deviceName: '',
    batteryLevel: null,
    lastError: '',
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
            driverReady: this.driverReady,
            driverLoading: this.driverLoading,
            deviceName: this.deviceName,
            batteryLevel: this.batteryLevel,
            lastError: this.lastError
        };
    },

    // Preload driver in background on page load so clicking Connect never expires Chrome's user gesture!
    preload() {
        if (!this.isSupported()) return Promise.resolve(false);
        if (this._connectGanCube) return Promise.resolve(true);
        if (this._preloadPromise) return this._preloadPromise;

        this.driverLoading = true;
        this.emit('status', this.getStatus());

        this._preloadPromise = import(DRIVER_URL)
            .then((mod) => {
                if (mod && typeof mod.connectGanCube === 'function') {
                    this._connectGanCube = mod.connectGanCube;
                    this.driverReady = true;
                    this.driverLoading = false;
                    this.lastError = '';
                    this.emit('status', this.getStatus());
                    return true;
                }
                throw new Error('GAN Web Bluetooth driver loaded without connectGanCube export.');
            })
            .catch((err) => {
                this.driverLoading = false;
                this.driverReady = false;
                this._preloadPromise = null;
                this.lastError = `Bluetooth driver failed to load: ${err && err.message ? err.message : String(err)}`;
                this.emit('status', this.getStatus());
                return false;
            });

        return this._preloadPromise;
    },

    connect(requestMacPrompt) {
        if (!this.isSupported()) {
            const msg = 'Web Bluetooth is not available in this browser. Open in Chrome/Edge on Desktop (or Bluefy on iPadOS).';
            this.lastError = msg;
            this.emit('status', this.getStatus());
            return Promise.reject(new Error(msg));
        }
        if (this.connecting) return Promise.resolve(this.getStatus());

        // If driver hasn't finished preloading yet, finish preload and ask user to tap once more
        // (calling requestDevice after an async network import expires Chrome's user-gesture token).
        if (!this._connectGanCube) {
            this.lastError = 'Loading Bluetooth driver — tap Connect once more in a second.';
            this.emit('status', this.getStatus());
            return this.preload().then((ok) => {
                if (!ok) throw new Error(this.lastError || 'Failed to load Bluetooth driver.');
                throw new Error('Bluetooth driver is now ready — tap Connect again to open the device picker.');
            });
        }

        this.connecting = true;
        this.lastError = '';
        this.emit('status', this.getStatus());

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

        // Call connectGanCube synchronously on the exact click call stack (zero awaits/microtasks before requestDevice!)
        let connectPromise;
        try {
            connectPromise = Promise.resolve(this._connectGanCube(macProvider));
        } catch (syncErr) {
            connectPromise = Promise.reject(syncErr);
        }

        return connectPromise
            .then(async (conn) => {
                this.conn = conn;
                this.connected = true;
                this.connecting = false;
                this.deviceName = conn.deviceName || 'GAN Smart Cube';
                this.batteryLevel = null;
                this.lastError = '';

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

                try {
                    await conn.sendCubeCommand({ type: 'REQUEST_BATTERY' });
                } catch (_) {}

                this.emit('status', this.getStatus());
                return this.getStatus();
            })
            .catch((err) => {
                this.connecting = false;
                this.connected = false;
                const msg = (err && err.message) ? err.message : String(err);
                if (!/cancelled|canceled/i.test(msg)) {
                    this.lastError = msg;
                }
                this.emit('status', this.getStatus());
                throw err;
            });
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
