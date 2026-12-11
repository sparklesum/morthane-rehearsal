#!/usr/bin/env python3
"""Makes the built-in Drum Hero warm-ups (original exercises, free to use): for each one a notes.chart
(the drum notes), song.ogg (a backing track: bass + pad) and drums.ogg (a guide drum track that plays
exactly the chart). Output: app/warmups/<id>/ and app/warmups/index.json.
Run: python3 tools/warmups.py   (needs numpy and ffmpeg)"""
import json, os, subprocess, wave
import numpy as np

ROOT = os.path.join(os.path.dirname(__file__), '..', 'app', 'warmups')
SR = 44100
RES = 192                      # ticks per quarter note in the .chart
rng = np.random.default_rng(7)

# lanes: (chart lane, cymbal?)  — same as Clone Hero pro drums
K, S, HH, RD, CR, T1, T2, FT = (0, 0), (1, 0), (2, 1), (3, 1), (4, 1), (2, 0), (3, 0), (4, 0)

# ---------- the exercises: per bar a list of (16th position, pad) ----------
def rock(bar):       return [(p, HH) for p in range(0, 16, 2)] + [(0, K), (8, K), (4, S), (12, S)]
def rock_crash(bar): n = rock(bar); n = [x for x in n if not (x[0] == 0 and x[1] == HH)]; return n + ([(0, CR)] if bar % 4 == 0 else [])
def hats16(bar):     return [(p, HH) for p in range(16)] + [(0, K), (8, K), (10, K), (4, S), (12, S)] + ([(0, CR)] if bar % 4 == 0 else [])
FILLS = [
    [(8, T1), (9, T1), (10, T2), (11, T2), (12, FT), (13, FT), (14, FT), (15, FT)],
    [(8, S), (9, S), (10, S), (11, T1), (12, T1), (13, T2), (14, T2), (15, FT)],
    [(p, [S, T1, T2, FT][p // 2 % 4]) for p in range(0, 16, 2)],
    [(p, [T1, T2, FT, S][p % 4]) for p in range(16)],
]
def fills(bar):
    if bar % 4 == 3:
        f = FILLS[(bar // 4) % 4]
        head = [] if f[0][0] == 0 else [(0, K), (0, HH), (2, HH), (4, S), (4, HH), (6, HH)]
        return head + f + [(p, K) for p, _ in f if p % 4 == 0 and p >= 8][:2]
    return rock_crash(bar)
def double_kick(bar):
    sect = (bar // 4) % 4
    if sect == 0: return [(p, HH) for p in range(0, 16, 2)] + [(p, K) for p in range(0, 16, 2)] + [(4, S), (12, S)]
    if sect == 1: return [(p, CR if p == 0 and bar % 4 == 0 else RD) for p in range(0, 16, 4)] + [(p, K) for p in range(16)] + [(4, S), (12, S)]
    if sect == 2: return [(p, HH) for p in range(0, 16, 2)] + [(p, K) for p in list(range(0, 4)) + list(range(8, 12))] + [(4, S), (12, S)]
    return [(p, CR) for p in (0, 8)] + [(p, K) for p in range(16)] + [(4, S), (12, S)]
NU = [0, 3, 6, 10, 11, 14]
def numetal(bar):
    if bar >= 12:     # half-time breakdown: snare on 3, big kicks, china/crash on quarters
        return [(p, CR) for p in range(0, 16, 4)] + [(0, K), (2, K), (3, K), (6, K), (10, K), (11, K), (14, K), (8, S)]
    return [(p, HH) for p in range(0, 16, 2)] + [(p, K) for p in NU] + [(4, S), (12, S)] + ([(0, CR)] if bar % 4 == 0 else [])

WARMUPS = [
    dict(id='w1-rock', name='Warm-up 1 · Rock beat', bpm=90, bars=16, fn=rock_crash, sections=[(0, 'GROOVE'), (8, 'GROOVE + CRASH')], key=40),
    dict(id='w2-hats16', name='Warm-up 2 · 16th hi-hat', bpm=100, bars=16, fn=hats16, sections=[(0, 'SIXTEENTHS'), (8, 'KEEP IT EVEN')], key=45),
    dict(id='w3-fills', name='Warm-up 3 · Fills around the kit', bpm=95, bars=16, fn=fills, sections=[(0, 'FILL 1'), (4, 'FILL 2'), (8, 'FILL 3'), (12, 'FILL 4')], key=43),
    dict(id='w4-double', name='Warm-up 4 · Double kick', bpm=110, bars=16, fn=double_kick, sections=[(0, 'EIGHTHS'), (4, 'SIXTEENTHS + RIDE'), (8, 'BURSTS'), (12, 'FULL SPEED')], key=40),
    dict(id='w5-numetal', name='Warm-up 5 · Nu-metal groove', bpm=100, bars=16, fn=numetal, sections=[(0, 'GROOVE'), (8, 'GROOVE + CRASH'), (12, 'BREAKDOWN')], key=38),
]

# ---------- sounds ----------
def env(n, a, d): t = np.arange(n) / SR; return np.minimum(1, t / max(a, 1e-4)) * np.exp(-t / d)
def kick(): n = int(SR * .35); t = np.arange(n) / SR; f = 45 + 110 * np.exp(-t * 30); return np.sin(2 * np.pi * np.cumsum(f) / SR) * env(n, .001, .12) * 1.0
def snare(): n = int(SR * .25); t = np.arange(n) / SR; return (rng.normal(0, .5, n) * env(n, .001, .06) + np.sin(2 * np.pi * 190 * t) * env(n, .001, .05) * .6) * .8
def hat(): n = int(SR * .08); x = rng.normal(0, 1, n); x = np.diff(np.concatenate([[0], x])); return x * env(n, .0005, .02) * .25
def ride(): n = int(SR * .6); t = np.arange(n) / SR; x = np.diff(np.concatenate([[0], rng.normal(0, 1, n)])); return (x * .15 + np.sin(2 * np.pi * 3100 * t) * .08) * env(n, .001, .25)
def crash(): n = int(SR * 1.4); x = np.diff(np.concatenate([[0], rng.normal(0, 1, n)])); return x * env(n, .002, .45) * .35
def tom(f): n = int(SR * .4); t = np.arange(n) / SR; ff = f * (1 + .5 * np.exp(-t * 25)); return np.sin(2 * np.pi * np.cumsum(ff) / SR) * env(n, .001, .15) * .8
SOUND = {K: kick(), S: snare(), HH: hat(), RD: ride(), CR: crash(), T1: tom(180), T2: tom(140), FT: tom(95)}

def bass_note(freq, n):
    t = np.arange(n) / SR
    saw = 2 * ((t * freq) % 1) - 1
    # a soft low-pass by averaging
    k = 24; saw = np.convolve(saw, np.ones(k) / k, mode='same')
    return saw * env(n, .005, .35) * .35
def pad(freqs, n):
    t = np.arange(n) / SR; x = sum(np.sin(2 * np.pi * f * t) + .3 * np.sin(2 * np.pi * f * 2.003 * t) for f in freqs)
    a = np.minimum(1, t / .3) * np.minimum(1, (n / SR - t) / .3)
    return x * a * .05

def write_ogg(path, x):
    x = np.clip(x / max(1e-9, np.max(np.abs(x))) * .85, -1, 1)
    wav = path + '.wav'
    with wave.open(wav, 'w') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((x * 32767).astype('<i2').tobytes())
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', wav, '-c:a', 'libvorbis', '-q:a', '3', path], check=True)
    os.unlink(wav)

def midi_hz(m): return 440 * 2 ** ((m - 69) / 12)

def build(w):
    out = os.path.join(ROOT, w['id']); os.makedirs(out, exist_ok=True)
    bpm, bars = w['bpm'], w['bars']; beat = 60 / bpm; six = beat / 4
    lead = 0                                          # the app gives its own count-in
    total = int(SR * (bars * 4 * beat + 2.5))
    drums, song = np.zeros(total), np.zeros(total)
    notes = []
    for bar in range(bars):
        for pos, pad_ in w['fn'](bar):
            tick = (bar * 16 + pos) * RES // 4
            notes.append((tick, pad_))
            i = int((bar * 16 + pos) * six * SR); snd = SOUND[pad_]; j = min(total, i + len(snd)); drums[i:j] += snd[:j - i]
    # backing: a riff in minor on the bar roots, bass in eighths, pad chords
    prog = [0, 0, -4, -2] if w['id'] != 'w5-numetal' else [0, 0, 1, -2]
    root = w['key']
    for bar in range(bars):
        r = root + prog[bar % 4]; i0 = int(bar * 16 * six * SR)
        for e in range(8):
            if w['id'] == 'w5-numetal' and bar < 12 and e % 2 == 1 and e not in (3, 5): continue
            i = i0 + int(e * 2 * six * SR); n = int(2 * six * SR * .9); song[i:i + n] += bass_note(midi_hz(r + (12 if e == 6 and bar % 2 else 0)), n)[:max(0, min(n, total - i))]
        n = int(16 * six * SR); song[i0:i0 + n] += pad([midi_hz(r + 24), midi_hz(r + 31), midi_hz(r + 27)], n)[:max(0, min(n, total - i0))]
    write_ogg(os.path.join(out, 'drums.ogg'), drums)
    write_ogg(os.path.join(out, 'song.ogg'), song)
    # the chart
    notes.sort()
    L = ['[Song]', '{', '  Name = "%s"' % w['name'], '  Artist = "Morthane warm-ups"', '  Charter = "Morthane"', '  Resolution = %d' % RES, '  Offset = 0', '}',
         '[SyncTrack]', '{', '  0 = TS 4', '  0 = B %d' % (bpm * 1000), '}', '[Events]', '{']
    L += ['  %d = E "section %s"' % (b * 16 * RES // 4, n) for b, n in w['sections']] + ['}', '[ExpertDrums]', '{']
    seen = set()
    for tick, (lane, cym) in notes:
        if (tick, lane) in seen: continue
        seen.add((tick, lane)); L.append('  %d = N %d 0' % (tick, lane))
        if cym and lane >= 2: L.append('  %d = N %d 0' % (tick, 64 + lane))
    L.append('}')
    open(os.path.join(out, 'notes.chart'), 'w').write('\n'.join(L) + '\n')
    open(os.path.join(out, 'song.ini'), 'w').write('[song]\nname = %s\nartist = Morthane warm-ups\ncharter = Morthane\npro_drums = True\n' % w['name'])
    return {'id': w['id'], 'chart': 'notes.chart', 'audio': ['song.ogg', 'drums.ogg'], 'name': w['name'], 'artist': '%d BPM' % bpm, 'charter': '', 'delay': 0, 'proDrums': True, 'notes': len(seen)}

if __name__ == '__main__':
    os.makedirs(ROOT, exist_ok=True)
    index = [build(w) for w in WARMUPS]
    json.dump({'songs': index}, open(os.path.join(ROOT, 'index.json'), 'w'), indent=1)
    for s in index: print(s['name'], s['notes'], 'notes')
