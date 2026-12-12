#!/usr/bin/env python3
"""Makes the phone app's built-in drum kit (original sounds, synthesised, free to use): 48 kHz 16-bit mono WAVs
in android/kit/default/. A metal-leaning kit: tight punchy kick, cracking snare, bright cymbals.
Run: python3 tools/drumkit.py   (needs numpy)"""
import os, wave
import numpy as np

SR = 48000
OUT = os.path.join(os.path.dirname(__file__), '..', 'android', 'kit', 'default')
rng = np.random.default_rng(11)

def t_(sec): return np.arange(int(SR * sec)) / SR
def env(t, a, d): return np.minimum(1, t / max(a, 1e-5)) * np.exp(-t / d)
def hp(x, k=1):            # crude high-pass: difference, k times
    for _ in range(k): x = np.diff(np.concatenate([[0], x]))
    return x
def lp(x, n):              # crude low-pass: moving average
    return np.convolve(x, np.ones(n) / n, mode='same')
def sat(x, drive):         # a bit of saturation for weight
    return np.tanh(x * drive) / np.tanh(drive)
def norm(x, peak=0.95): return x / max(1e-9, np.max(np.abs(x))) * peak
def save(name, x):
    os.makedirs(OUT, exist_ok=True)
    x = np.clip(x, -1, 1)
    with wave.open(os.path.join(OUT, name + '.wav'), 'w') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((x * 32767).astype('<i2').tobytes())

def kick():
    t = t_(0.45); f = 48 + 140 * np.exp(-t * 38)
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) * env(t, 0.0008, 0.16)
    click = hp(rng.normal(0, 1, len(t)), 2) * env(t, 0.0002, 0.004) * 0.6
    beater = np.sin(2 * np.pi * 1800 * t) * env(t, 0.0002, 0.006) * 0.3
    return norm(sat(body + click + beater, 2.2))
def snare(rim=False):
    t = t_(0.4)
    tone = (np.sin(2 * np.pi * 185 * t) + 0.5 * np.sin(2 * np.pi * 330 * t)) * env(t, 0.0005, 0.05)
    wires = lp(hp(rng.normal(0, 1, len(t)), 1), 3) * env(t, 0.0008, 0.13 if not rim else 0.06)
    crack = hp(rng.normal(0, 1, len(t)), 2) * env(t, 0.0002, 0.008)
    x = tone * (0.9 if not rim else 0.4) + wires * 0.8 + crack * (0.5 if not rim else 1.2)
    if rim: x += np.sin(2 * np.pi * 900 * t) * env(t, 0.0002, 0.02) * 0.8
    return norm(sat(x, 1.8))
def hat(open_=False, pedal=False):
    t = t_(0.9 if open_ else 0.12)
    metal = sum(np.sign(np.sin(2 * np.pi * f * t + rng.random() * 6)) for f in (3140, 4770, 5560, 6910, 8100, 9300))
    x = hp(metal * 0.3 + rng.normal(0, 0.6, len(t)), 2)
    d = 0.32 if open_ else (0.018 if pedal else 0.035)
    return norm(x * env(t, 0.0004, d), 0.8 if not pedal else 0.55)
def tom(f0, dec):
    t = t_(0.9); f = f0 * (1 + 0.35 * np.exp(-t * 18))
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) * env(t, 0.0008, dec)
    stick = hp(rng.normal(0, 1, len(t)), 2) * env(t, 0.0002, 0.006) * 0.4
    return norm(sat(body + stick + 0.25 * np.sin(2 * np.pi * np.cumsum(f * 1.5) / SR) * env(t, 0.001, dec * 0.5), 1.6))
def cymbal(dur, bright, d, ring=()):
    t = t_(dur)
    x = hp(rng.normal(0, 1, len(t)), 1) * 0.6
    x += sum(np.sin(2 * np.pi * f * t + rng.random() * 6) * 0.08 for f in rng.uniform(2500, 9000, 24))
    for f, a in ring: x += np.sin(2 * np.pi * f * t) * a
    x = hp(x, bright)
    return norm(x * env(t, 0.002, d), 0.85)

if __name__ == '__main__':
    save('kick', kick())
    save('snare', snare())
    save('snare_rim', snare(rim=True))
    save('hh_closed', hat())
    save('hh_open', hat(open_=True))
    save('hh_pedal', hat(pedal=True))
    save('tom1', tom(210, 0.22))
    save('tom2', tom(160, 0.26))
    save('tom3', tom(110, 0.32))
    save('crash', cymbal(2.6, 1, 0.9))
    save('ride', cymbal(2.2, 2, 0.7, ring=((2900, 0.25), (4300, 0.12))) * 0.7)
    save('ride_bell', cymbal(1.6, 1, 0.6, ring=((1450, 0.6), (2900, 0.4), (4350, 0.2))))
    save('china', sat(cymbal(2.0, 1, 0.6) * 1.6, 3) * 0.8)
    print('kit ready:', sorted(os.listdir(OUT)))
