"""Generates the original cue audio used by the Cuegrade test scene.
Speech: Piper TTS, en_US-libritts_r-medium (LibriTTS-R, CC BY 4.0). Music: synthesised here.
Run: .obs-sandbox/tts/bin/python scripts/fixtures/make_cues.py"""
import sys, wave, numpy as np
SCAN=sys.argv[1:]==['scan']
ARG=[] if SCAN else [int(a) for a in sys.argv[1:]]
from piper_tts import PiperVoice, SynthesisConfig
OUT='fixtures/cues'; SR=48000
LINES={'host':(ARG[0] if ARG else 0,"Welcome back to Field Notes. Today I'm talking with someone who spent a whole year recording rivers."),
 'guest':(ARG[1] if ARG else 1,"Thanks for having me. The first thing I learned is that no river sounds the same twice."),
 'talkback':(ARG[2] if ARG else 2,"Producer to host. This is a private test message. Please wrap up in two minutes.")}
def f0(x,sr):
    v=[]
    for i in range(0,len(x)-2048,1024):
        s=x[i:i+2048]
        if np.sqrt((s**2).mean())<.03: continue
        s=s-s.mean(); a=np.correlate(s,s,'full')[2047:]; lo,hi=int(sr/350),int(sr/70); k=lo+a[lo:hi].argmax()
        if a[k]>.5*a[0]: v.append(sr/k)
    return float(np.median(v)) if v else 0
def say(v,spk,t):
    x=np.concatenate([c.audio_float_array for c in v.synthesize(t,syn_config=SynthesisConfig(speaker_id=spk,length_scale=.95,noise_scale=.5,noise_w_scale=.7))])
    sr=v.config.sample_rate; return x,sr
def finish(x,sr,rms_db=-20):
    n=int(len(x)*SR/sr); X=np.fft.rfft(x); Y=np.zeros(n//2+1,complex); m=min(len(X),len(Y)); Y[:m]=X[:m]; y=np.fft.irfft(Y,n)*n/len(x)
    y*=10**(rms_db/20)/np.sqrt((y**2).mean()); p=np.abs(y).max()
    if p>.84: y=np.tanh(y/.84)*.84
    f=480; y[:f]*=np.linspace(0,1,f); y[-f:]*=np.linspace(1,0,f); return y
def write(n,y):
    s=(np.clip(y,-1,1)*32767).astype('<i2'); st=np.repeat(s[:,None],2,1)
    with wave.open(f'{OUT}/{n}.wav','wb') as w: w.setnchannels(2);w.setsampwidth(2);w.setframerate(SR);w.writeframes(st.tobytes())
    print(n,round(len(y)/SR,2),'s peak',round(float(np.abs(y).max()),2))
if __name__=='__main__':
    v=PiperVoice.load('.obs-sandbox/voice/m.onnx',config_path='.obs-sandbox/voice/m.onnx.json')
    if SCAN:
        for s in range(0,120,6): x,sr=say(v,s,LINES['host'][1]); print(s,round(f0(x,sr)),round(len(x)/sr,1))
        sys.exit()
    for n,(s,t) in LINES.items(): write(n,finish(*say(v,s,t)))
    t=np.arange(int(SR*4.8))/SR; y=np.zeros_like(t)
    for i,fr in enumerate([220,261.63,329.63,392,329.63,261.63,293.66,349.23,440,349.23]):
        u=t-i*.45; g=(u>0)*np.exp(-np.clip(u,0,None)*2.6); y+=g*(np.sin(2*np.pi*fr*u)+.35*np.sin(4*np.pi*fr*u)+.12*np.sin(6*np.pi*fr*u))
    write('music',finish(y,SR,-22))
