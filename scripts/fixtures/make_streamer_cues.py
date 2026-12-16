"""Cue audio for the streamer sample. Speech: Piper en_US-libritts_r-medium (LibriTTS-R, CC BY 4.0). Game sounds are synthesised here.
Run: .obs-sandbox/tts/bin/python scripts/fixtures/make_streamer_cues.py"""
import sys, numpy as np
sys.argv = sys.argv[:1]
from make_cues import PiperVoice, SR, finish, say, write
v = PiperVoice.load('.obs-sandbox/voice/m.onnx', config_path='.obs-sandbox/voice/m.onnx.json')
write('mic', finish(*say(v, 12, "Okay chat, last boss of the night. If I lose this one, I have to play with the steering wheel.")))
x, sr = say(v, 30, "Hey, are you recording right now? Don't put this in the video, but I got the job!")
F = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1/sr); F[(f < 320) | (f > 3300)] = 0  # voice-call bandwidth
write('discord', finish(np.fft.irfft(F, len(x)), sr))
n = int(SR*4.8); t = np.arange(n)/SR; y = np.zeros(n); rng = np.random.default_rng(7)
def zap(at, hi, lo, d, g):
    i = int(at*SR); m = int(d*SR); u = np.arange(m)/SR; p = 2*np.pi*np.cumsum(hi*(lo/hi)**(u/d))/SR
    y[i:i+m] += (g*np.sign(np.sin(p))*.5*np.exp(-u*5/d*.6))[:n-i]
def boom(at, d, g):
    i = int(at*SR); m = min(int(d*SR), n-i); u = np.arange(m)/SR; w = np.convolve(rng.standard_normal(m), np.ones(60)/60, 'same')*6
    y[i:i+m] += g*(w*.6+np.sin(2*np.pi*(38*u+9*np.exp(-u*9))))*np.exp(-u*3.4)
for k, at in enumerate([.1, .34, .58, 1.5, 1.72, 1.94, 2.16, 3.1]): zap(at, 1500-60*k, 240, .22, .7)
boom(.82, .9, 1); boom(2.4, .9, 1); boom(3.7, 1.1, 1.2)
for k, fr in enumerate([523, 659, 784, 1047]): 
    i = int((3.28+k*.1)*SR); m = int(.16*SR); u = np.arange(m)/SR; y[i:i+m] += .6*np.sign(np.sin(2*np.pi*fr*u))*.5*np.exp(-u*9)
y += .05*np.sin(2*np.pi*55*t)*(1+.4*np.sin(2*np.pi*3*t))
write('game', finish(y, SR, -20))
