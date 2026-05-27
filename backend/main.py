import os
import uuid
import asyncio
import tempfile
import subprocess
from pathlib import Path
from typing import Optional, List
from fastapi import FastAPI, UploadFile, File, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
import json
import shutil
import librosa
import numpy as np
import soundfile as sf
from scipy.signal import butter, filtfilt
import pyrubberband as pyrb

app = FastAPI(title="BeatForge API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

UPLOAD_DIR = Path("/tmp/beatforge/uploads")
OUTPUT_DIR = Path("/tmp/beatforge/outputs")
STEMS_DIR = Path("/tmp/beatforge/stems")

for d in [UPLOAD_DIR, OUTPUT_DIR, STEMS_DIR]:
    d.mkdir(parents=True, exist_ok=True)

jobs: dict = {}


class EffectParams(BaseModel):
    type: str
    params: dict = {}


class TrackConfig(BaseModel):
    stem_path: str
    start_time: float = 0.0
    volume: float = 1.0
    effects: List[EffectParams] = []
    loop: bool = False
    loop_count: int = 1


class MixRequest(BaseModel):
    tracks: List[TrackConfig]
    bpm: Optional[float] = None
    output_format: str = "mp3"
    normalize: bool = True


class ProcessRequest(BaseModel):
    file_id: str
    prompt: str
    stem_type: Optional[str] = None  # vocals, drums, bass, other, all


def apply_effect(audio: np.ndarray, sr: int, effect: EffectParams) -> np.ndarray:
    t = effect.type
    p = effect.params

    if t == "reverb":
        room = p.get("room", 0.5)
        decay = p.get("decay", 2.0)
        wet = p.get("wet", 0.4)
        impulse_len = int(sr * decay)
        t_arr = np.linspace(0, decay, impulse_len)
        ir = np.exp(-6 * t_arr / decay) * np.random.randn(impulse_len)
        ir *= np.hanning(impulse_len)
        from scipy.signal import fftconvolve
        wet_signal = fftconvolve(audio, ir[:len(ir)//2])[:len(audio)]
        wet_signal = wet_signal / (np.max(np.abs(wet_signal)) + 1e-8)
        return (1 - wet) * audio + wet * wet_signal

    elif t == "delay":
        delay_ms = p.get("delay_ms", 300)
        feedback = p.get("feedback", 0.4)
        wet = p.get("wet", 0.5)
        delay_samples = int(sr * delay_ms / 1000)
        result = audio.copy()
        delayed = np.zeros_like(audio)
        for i in range(1, 5):
            offset = delay_samples * i
            amp = feedback ** i
            if offset < len(audio):
                delayed[offset:] += audio[:len(audio)-offset] * amp
        return (1 - wet) * audio + wet * delayed

    elif t == "distortion":
        drive = p.get("drive", 5.0)
        tone = p.get("tone", 0.5)
        distorted = np.tanh(audio * drive)
        # tone filter
        nyq = sr / 2
        cutoff = 500 + tone * 8000
        b, a = butter(2, min(cutoff/nyq, 0.99), btype='low')
        return filtfilt(b, a, distorted)

    elif t == "lowpass":
        cutoff = p.get("cutoff", 2000)
        nyq = sr / 2
        b, a = butter(4, min(cutoff/nyq, 0.99), btype='low')
        return filtfilt(b, a, audio)

    elif t == "highpass":
        cutoff = p.get("cutoff", 200)
        nyq = sr / 2
        b, a = butter(4, max(cutoff/nyq, 0.001), btype='high')
        return filtfilt(b, a, audio)

    elif t == "pitch_shift":
        semitones = p.get("semitones", 0)
        if semitones != 0:
            return pyrb.pitch_shift(audio, sr, semitones)
        return audio

    elif t == "time_stretch":
        rate = p.get("rate", 1.0)
        if rate != 1.0 and 0.1 <= rate <= 4.0:
            return pyrb.time_stretch(audio, sr, rate)
        return audio

    elif t == "chorus":
        depth = p.get("depth", 0.003)
        rate_hz = p.get("rate", 1.5)
        wet = p.get("wet", 0.5)
        t_arr = np.arange(len(audio)) / sr
        mod = (depth * sr * np.sin(2 * np.pi * rate_hz * t_arr)).astype(int)
        delayed = np.zeros_like(audio)
        for i, d in enumerate(mod):
            j = i - abs(d)
            if j >= 0:
                delayed[i] = audio[j]
        return (1 - wet) * audio + wet * delayed

    elif t == "flanger":
        max_delay = p.get("max_delay", 0.005)
        rate_hz = p.get("rate", 0.5)
        wet = p.get("wet", 0.5)
        t_arr = np.arange(len(audio)) / sr
        mod = (max_delay * sr * (0.5 + 0.5 * np.sin(2 * np.pi * rate_hz * t_arr))).astype(int)
        flanged = np.zeros_like(audio)
        for i, d in enumerate(mod):
            j = i - d
            if j >= 0:
                flanged[i] = audio[j]
        return (1 - wet) * audio + wet * flanged

    elif t == "phaser":
        rate_hz = p.get("rate", 0.5)
        depth = p.get("depth", 0.8)
        wet = p.get("wet", 0.5)
        t_arr = np.arange(len(audio)) / sr
        phase_mod = depth * np.sin(2 * np.pi * rate_hz * t_arr)
        phased = audio * np.cos(phase_mod * np.pi)
        return (1 - wet) * audio + wet * phased

    elif t == "bitcrush":
        bits = p.get("bits", 8)
        steps = 2 ** bits
        crushed = np.round(audio * steps) / steps
        return crushed

    elif t == "vinyl":
        noise_level = p.get("noise", 0.02)
        crackle_rate = p.get("crackle", 0.001)
        noise = np.random.normal(0, noise_level, len(audio))
        crackle_mask = np.random.random(len(audio)) < crackle_rate
        crackle = np.random.uniform(-0.3, 0.3, len(audio)) * crackle_mask
        # lo-fi lowpass
        b, a = butter(2, 8000/(sr/2), btype='low')
        filtered = filtfilt(b, a, audio)
        return filtered + noise + crackle

    elif t == "tape_stop":
        duration = p.get("duration", 1.0)
        samples = int(sr * duration)
        n = min(samples, len(audio))
        rates = np.linspace(1.0, 0.01, n)
        result = np.zeros(len(audio))
        pos = 0.0
        out_idx = 0
        for i in range(n):
            idx = int(pos)
            if idx < len(audio) - 1:
                frac = pos - idx
                result[out_idx] = audio[idx] * (1 - frac) + audio[idx+1] * frac
            pos += rates[i]
            out_idx += 1
        return result[:out_idx]

    elif t == "stutter":
        chunk_ms = p.get("chunk_ms", 100)
        repeats = p.get("repeats", 4)
        chunk_samples = int(sr * chunk_ms / 1000)
        result = []
        i = 0
        while i < len(audio):
            chunk = audio[i:i+chunk_samples]
            for _ in range(repeats):
                result.append(chunk)
            i += chunk_samples
        return np.concatenate(result)[:len(audio)]

    elif t == "eq":
        low_gain = p.get("low", 0)
        mid_gain = p.get("mid", 0)
        high_gain = p.get("high", 0)
        nyq = sr / 2
        b_low, a_low = butter(2, 300/nyq, btype='low')
        b_mid_lo, a_mid_lo = butter(2, 300/nyq, btype='high')
        b_mid_hi, a_mid_hi = butter(2, 3000/nyq, btype='low')
        b_high, a_high = butter(2, 3000/nyq, btype='high')
        low = filtfilt(b_low, a_low, audio) * (10 ** (low_gain/20))
        mid = filtfilt(b_mid_lo, a_mid_lo, filtfilt(b_mid_hi, a_mid_hi, audio)) * (10 ** (mid_gain/20))
        high = filtfilt(b_high, a_high, audio) * (10 ** (high_gain/20))
        return low + mid + high

    elif t == "compress":
        threshold = p.get("threshold", -20)
        ratio = p.get("ratio", 4)
        makeup = p.get("makeup", 6)
        thresh_lin = 10 ** (threshold / 20)
        makeup_lin = 10 ** (makeup / 20)
        abs_audio = np.abs(audio)
        gain = np.where(abs_audio > thresh_lin,
                        thresh_lin + (abs_audio - thresh_lin) / ratio,
                        abs_audio)
        gain_factor = np.where(abs_audio > 0, gain / (abs_audio + 1e-8), 1.0)
        return audio * gain_factor * makeup_lin

    elif t == "autotune":
        scale = p.get("scale", "major")
        strength = p.get("strength", 0.8)
        try:
            return _autotune(audio, sr, scale, strength)
        except Exception:
            return audio

    elif t == "vocoder":
        carrier_freq = p.get("carrier", 200)
        bands = p.get("bands", 16)
        return _vocoder(audio, sr, carrier_freq, bands)

    elif t == "robot":
        freq = p.get("freq", 100)
        t_arr = np.arange(len(audio)) / sr
        carrier = np.sin(2 * np.pi * freq * t_arr)
        return audio * carrier

    elif t == "reverse":
        return audio[::-1]

    elif t == "normalize":
        peak = np.max(np.abs(audio))
        if peak > 0:
            return audio / peak * 0.95
        return audio

    elif t == "fade_in":
        duration = p.get("duration", 0.5)
        n = int(sr * duration)
        n = min(n, len(audio))
        fade = np.linspace(0, 1, n)
        result = audio.copy()
        result[:n] *= fade
        return result

    elif t == "fade_out":
        duration = p.get("duration", 0.5)
        n = int(sr * duration)
        n = min(n, len(audio))
        fade = np.linspace(1, 0, n)
        result = audio.copy()
        result[-n:] *= fade
        return result

    return audio


def _autotune(audio: np.ndarray, sr: int, scale: str, strength: float) -> np.ndarray:
    SCALES = {
        "major": [0, 2, 4, 5, 7, 9, 11],
        "minor": [0, 2, 3, 5, 7, 8, 10],
        "pentatonic": [0, 2, 4, 7, 9],
        "blues": [0, 3, 5, 6, 7, 10],
        "chromatic": list(range(12)),
    }
    scale_notes = SCALES.get(scale, SCALES["major"])

    try:
        f0, voiced_flag, _ = librosa.pyin(
            audio, fmin=librosa.note_to_hz('C2'),
            fmax=librosa.note_to_hz('C6'), sr=sr
        )
        if f0 is None or np.all(np.isnan(f0)):
            return audio

        result = audio.copy()
        hop = 512
        for i, (freq, voiced) in enumerate(zip(f0, voiced_flag)):
            if not voiced or np.isnan(freq) or freq <= 0:
                continue
            midi = librosa.hz_to_midi(freq)
            octave = int(midi) // 12
            note = int(midi) % 12
            nearest = min(scale_notes, key=lambda n: abs(n - note))
            target_midi = octave * 12 + nearest
            shift = (target_midi - midi) * strength
            start = i * hop
            end = min(start + hop * 2, len(audio))
            if end > start:
                chunk = audio[start:end]
                if len(chunk) > 256:
                    shifted = pyrb.pitch_shift(chunk, sr, shift)
                    result[start:start+len(shifted)] = shifted[:end-start]
        return result
    except Exception:
        return audio


def _vocoder(audio: np.ndarray, sr: int, carrier_freq: float, bands: int) -> np.ndarray:
    t = np.arange(len(audio)) / sr
    carrier = np.zeros(len(audio))
    for h in range(1, 8):
        carrier += np.sin(2 * np.pi * carrier_freq * h * t) / h

    freqs = np.logspace(np.log10(80), np.log10(8000), bands + 1)
    result = np.zeros_like(audio)
    nyq = sr / 2
    for i in range(bands):
        lo = freqs[i] / nyq
        hi = freqs[i+1] / nyq
        if lo >= 1 or hi >= 1:
            continue
        b, a = butter(2, [max(lo, 0.001), min(hi, 0.999)], btype='band')
        env_signal = filtfilt(b, a, np.abs(audio))
        carrier_band = filtfilt(b, a, carrier)
        result += env_signal * carrier_band
    return result / (np.max(np.abs(result)) + 1e-8)


@app.post("/upload")
async def upload_video(file: UploadFile = File(...)):
    file_id = str(uuid.uuid4())
    ext = Path(file.filename).suffix.lower()
    allowed = {'.mp4', '.mov', '.avi', '.mkv', '.webm', '.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'}
    if ext not in allowed:
        raise HTTPException(400, f"Format not supported: {ext}")

    save_path = UPLOAD_DIR / f"{file_id}{ext}"
    with open(save_path, "wb") as f:
        content = await file.read()
        f.write(content)

    # Extract audio
    audio_path = UPLOAD_DIR / f"{file_id}.wav"
    if ext not in {'.wav'}:
        cmd = [
            "ffmpeg", "-i", str(save_path),
            "-vn", "-ac", "2", "-ar", "44100",
            "-acodec", "pcm_s16le", str(audio_path), "-y", "-loglevel", "error"
        ]
        result = subprocess.run(cmd, capture_output=True)
        if result.returncode != 0:
            raise HTTPException(500, "Failed to extract audio")
    else:
        shutil.copy(save_path, audio_path)

    # Get duration
    try:
        y, sr = librosa.load(str(audio_path), sr=None, mono=True, duration=30)
        duration = librosa.get_duration(y=y, sr=sr)
    except Exception:
        duration = 0

    # Generate waveform peaks for visualization
    try:
        y_peaks, _ = librosa.load(str(audio_path), sr=8000, mono=True)
        n_peaks = 200
        chunk = max(1, len(y_peaks) // n_peaks)
        peaks = [float(np.max(np.abs(y_peaks[i*chunk:(i+1)*chunk])))
                 for i in range(n_peaks)]
        max_peak = max(peaks) if peaks else 1
        peaks = [p / max_peak for p in peaks]
    except Exception:
        peaks = [0.5] * 200

    jobs[file_id] = {
        "status": "ready",
        "filename": file.filename,
        "audio_path": str(audio_path),
        "original_path": str(save_path),
        "duration": duration,
        "peaks": peaks,
        "stems": {}
    }

    return {
        "file_id": file_id,
        "filename": file.filename,
        "duration": duration,
        "peaks": peaks,
        "status": "ready"
    }


@app.post("/separate/{file_id}")
async def separate_stems(file_id: str, background_tasks: BackgroundTasks):
    if file_id not in jobs:
        raise HTTPException(404, "File not found")

    jobs[file_id]["status"] = "separating"
    background_tasks.add_task(_run_demucs, file_id)
    return {"status": "separating", "file_id": file_id}


async def _run_demucs(file_id: str):
    job = jobs[file_id]
    audio_path = job["audio_path"]
    out_dir = STEMS_DIR / file_id
    out_dir.mkdir(exist_ok=True)

    try:
        cmd = [
            "python", "-m", "demucs",
            "--two-stems", "vocals",
            "-o", str(out_dir),
            str(audio_path),
            "--mp3"
        ]
        proc = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
        )
        stdout, stderr = await proc.communicate()

        if proc.returncode != 0:
            # fallback: simple vocal isolation via spectral subtraction
            _simple_stem_split(audio_path, out_dir, file_id)
        else:
            # Find output files
            for p in out_dir.rglob("*.mp3"):
                stem_name = p.stem
                jobs[file_id]["stems"][stem_name] = str(p)

        # Generate peaks for each stem
        for stem_name, stem_path in jobs[file_id]["stems"].items():
            try:
                y, _ = librosa.load(stem_path, sr=8000, mono=True)
                n_peaks = 200
                chunk = max(1, len(y) // n_peaks)
                peaks = [float(np.max(np.abs(y[i*chunk:(i+1)*chunk])))
                         for i in range(n_peaks)]
                max_p = max(peaks) if peaks else 1
                jobs[file_id].setdefault("stem_peaks", {})[stem_name] = [
                    p/max_p for p in peaks
                ]
            except Exception:
                pass

        jobs[file_id]["status"] = "separated"
    except Exception as e:
        _simple_stem_split(audio_path, out_dir, file_id)
        jobs[file_id]["status"] = "separated"


def _simple_stem_split(audio_path: str, out_dir: Path, file_id: str):
    """Fallback: basic frequency-based stem approximation"""
    try:
        y, sr = librosa.load(audio_path, sr=44100)
        if y.ndim > 1:
            y = y.mean(axis=0)

        nyq = sr / 2

        # Bass: 20-300Hz
        b, a = butter(4, 300/nyq, btype='low')
        bass = filtfilt(b, a, y)

        # Drums: transient extraction
        onset_env = librosa.onset.onset_strength(y=y, sr=sr)
        times = librosa.times_like(onset_env, sr=sr)
        hop = 512
        drums = np.zeros_like(y)
        for onset_time in librosa.onset.onset_detect(onset_envelope=onset_env, sr=sr, units='time'):
            idx = int(onset_time * sr)
            w = int(0.05 * sr)
            drums[max(0,idx-w):min(len(y),idx+w)] += y[max(0,idx-w):min(len(y),idx+w)]

        # Vocals: 300-3000Hz bandpass
        b_lo, a_lo = butter(4, 300/nyq, btype='high')
        b_hi, a_hi = butter(4, 3000/nyq, btype='low')
        vocals = filtfilt(b_hi, a_hi, filtfilt(b_lo, a_lo, y))

        # Other: residual
        other = y - bass * 0.7 - vocals * 0.7

        stems = {
            "bass": bass,
            "drums": drums,
            "vocals": vocals,
            "other": other
        }

        for name, audio in stems.items():
            path = out_dir / f"{name}.wav"
            sf.write(str(path), audio, sr)
            jobs[file_id]["stems"][name] = str(path)

    except Exception as e:
        pass


@app.get("/status/{file_id}")
async def get_status(file_id: str):
    if file_id not in jobs:
        raise HTTPException(404, "Not found")
    job = jobs[file_id]
    return {
        "status": job["status"],
        "stems": list(job.get("stems", {}).keys()),
        "stem_peaks": job.get("stem_peaks", {}),
        "duration": job.get("duration", 0),
        "peaks": job.get("peaks", []),
    }


@app.post("/process/{file_id}")
async def process_stem(file_id: str, req: ProcessRequest, background_tasks: BackgroundTasks):
    """Apply AI prompt to stem and return processed audio"""
    if file_id not in jobs:
        raise HTTPException(404, "Not found")

    job_id = str(uuid.uuid4())
    background_tasks.add_task(_process_with_prompt, file_id, job_id, req)
    return {"job_id": job_id, "status": "processing"}


async def _process_with_prompt(file_id: str, job_id: str, req: ProcessRequest):
    jobs[f"proc_{job_id}"] = {"status": "processing"}
    try:
        job = jobs[file_id]
        # Determine source audio
        if req.stem_type and req.stem_type in job.get("stems", {}):
            src_path = job["stems"][req.stem_type]
        else:
            src_path = job["audio_path"]

        y, sr = librosa.load(src_path, sr=44100)
        if y.ndim > 1:
            y = y.mean(axis=0)

        # Parse prompt to effects
        effects = _prompt_to_effects(req.prompt)
        for eff in effects:
            y = apply_effect(y, sr, eff)

        # Normalize
        peak = np.max(np.abs(y))
        if peak > 0:
            y = y / peak * 0.9

        out_path = OUTPUT_DIR / f"{job_id}.wav"
        sf.write(str(out_path), y, sr)

        # Generate peaks
        y_peaks = librosa.resample(y, orig_sr=sr, target_sr=8000)
        n_peaks = 200
        chunk = max(1, len(y_peaks) // n_peaks)
        peaks = [float(np.max(np.abs(y_peaks[i*chunk:(i+1)*chunk])))
                 for i in range(n_peaks)]
        max_p = max(peaks) if peaks else 1
        peaks = [p/max_p for p in peaks]

        jobs[f"proc_{job_id}"] = {
            "status": "done",
            "path": str(out_path),
            "peaks": peaks,
            "effects_applied": [e.type for e in effects],
            "duration": len(y) / sr
        }
    except Exception as e:
        jobs[f"proc_{job_id}"] = {"status": "error", "error": str(e)}


def _prompt_to_effects(prompt: str) -> List[EffectParams]:
    p = prompt.lower()
    effects = []

    # Pitch
    if any(w in p for w in ["pitch up", "вище", "підвищ", "higher pitch"]):
        semi = 3
        if "трохи" in p or "slightly" in p: semi = 2
        if "сильно" in p or "сильно" in p or "octave" in p: semi = 12
        effects.append(EffectParams(type="pitch_shift", params={"semitones": semi}))
    if any(w in p for w in ["pitch down", "нижче", "знизь", "lower pitch"]):
        semi = -3
        if "octave" in p: semi = -12
        effects.append(EffectParams(type="pitch_shift", params={"semitones": semi}))

    # Speed
    if any(w in p for w in ["прискор", "speed up", "faster", "fast", "швидш"]):
        rate = 1.5
        if "2x" in p: rate = 2.0
        if "трохи" in p: rate = 1.2
        effects.append(EffectParams(type="time_stretch", params={"rate": rate}))
    if any(w in p for w in ["уповільн", "slow", "slower", "повільн"]):
        rate = 0.7
        if "0.5" in p: rate = 0.5
        if "трохи" in p: rate = 0.85
        effects.append(EffectParams(type="time_stretch", params={"rate": rate}))

    # Reverb
    if any(w in p for w in ["reverb", "реверб", "зал", "hall", "простір", "space", "room"]):
        room = 0.5
        if any(w in p for w in ["великий", "big", "cathedral", "cathedral", "huge"]): room = 0.9
        if any(w in p for w in ["малий", "small", "short"]): room = 0.3
        effects.append(EffectParams(type="reverb", params={"room": room, "decay": 2.0, "wet": 0.45}))

    # Delay
    if any(w in p for w in ["delay", "делей", "echo", "ехо", "відлуння"]):
        effects.append(EffectParams(type="delay", params={"delay_ms": 300, "feedback": 0.4, "wet": 0.5}))

    # Distortion
    if any(w in p for w in ["distort", "дисторш", "overdrive", "overd", "grunge", "грандж", "fuzzy", "dirty"]):
        drive = 5.0
        if "heavy" in p or "сильно" in p: drive = 10.0
        effects.append(EffectParams(type="distortion", params={"drive": drive}))

    # Filter
    if any(w in p for w in ["bass boost", "бас буст", "мало баса", "lowpass", "low pass"]):
        effects.append(EffectParams(type="lowpass", params={"cutoff": 1500}))
    if any(w in p for w in ["treble", "верх", "highpass", "high pass", "яскрав"]):
        effects.append(EffectParams(type="highpass", params={"cutoff": 400}))

    # Chorus/Flanger
    if any(w in p for w in ["chorus", "корус", "хорус"]):
        effects.append(EffectParams(type="chorus", params={"depth": 0.003, "rate": 1.5, "wet": 0.5}))
    if any(w in p for w in ["flanger", "флангер"]):
        effects.append(EffectParams(type="flanger", params={"max_delay": 0.005, "rate": 0.5, "wet": 0.6}))
    if any(w in p for w in ["phaser", "фейзер"]):
        effects.append(EffectParams(type="phaser", params={"rate": 0.5, "depth": 0.8, "wet": 0.5}))

    # Special
    if any(w in p for w in ["bitcrush", "lo-fi", "lofi", "лофі", "8bit", "8 bit", "піксел"]):
        bits = 8 if "8bit" in p else 6
        effects.append(EffectParams(type="bitcrush", params={"bits": bits}))
    if any(w in p for w in ["vinyl", "вініл", "платівка", "старий", "vintage", "old"]):
        effects.append(EffectParams(type="vinyl", params={"noise": 0.02, "crackle": 0.001}))
    if any(w in p for w in ["tape stop", "стоп", "затухан"]):
        effects.append(EffectParams(type="tape_stop", params={"duration": 1.0}))
    if any(w in p for w in ["stutter", "статтер", "заїкан"]):
        effects.append(EffectParams(type="stutter", params={"chunk_ms": 80, "repeats": 3}))
    if any(w in p for w in ["reverse", "реверс", "навпаки", "задом"]):
        effects.append(EffectParams(type="reverse"))

    # Autotune
    if any(w in p for w in ["autotune", "автотюн", "tune", "тюн"]):
        scale = "major"
        if any(w in p for w in ["minor", "мінор"]): scale = "minor"
        if any(w in p for w in ["penta", "пента"]): scale = "pentatonic"
        if any(w in p for w in ["blues", "блюз"]): scale = "blues"
        strength = 0.8
        if any(w in p for w in ["hard", "сильн", "100%"]): strength = 1.0
        if any(w in p for w in ["subtle", "легк", "трохи"]): strength = 0.4
        effects.append(EffectParams(type="autotune", params={"scale": scale, "strength": strength}))

    # Vocal effects
    if any(w in p for w in ["robot", "робот"]): effects.append(EffectParams(type="robot", params={"freq": 100}))
    if any(w in p for w in ["vocoder", "вокодер"]): effects.append(EffectParams(type="vocoder", params={"carrier": 200, "bands": 16}))

    # EQ
    if any(w in p for w in ["eq", "equaliz", "еквалайз"]):
        bass_boost = 3 if any(w in p for w in ["bass", "бас"]) else 0
        effects.append(EffectParams(type="eq", params={"low": bass_boost, "mid": 0, "high": 2}))

    # Compress
    if any(w in p for w in ["compress", "компрес", "pump", "пульсац"]):
        effects.append(EffectParams(type="compress", params={"threshold": -18, "ratio": 4, "makeup": 4}))

    # Fade
    if any(w in p for w in ["fade in", "фейд ін"]): effects.append(EffectParams(type="fade_in", params={"duration": 0.5}))
    if any(w in p for w in ["fade out", "фейд аут"]): effects.append(EffectParams(type="fade_out", params={"duration": 0.5}))
    if any(w in p for w in ["normalize", "нормалізу"]): effects.append(EffectParams(type="normalize"))

    # If no effects detected, try to extract something smart
    if not effects:
        if any(w in p for w in ["чистий", "clean", "dry"]): pass
        elif any(w in p for w in ["bass", "бас"]): effects.append(EffectParams(type="lowpass", params={"cutoff": 300}))
        elif any(w in p for w in ["вокал", "vocal", "голос", "voice"]):
            effects.append(EffectParams(type="highpass", params={"cutoff": 200}))
            effects.append(EffectParams(type="compress", params={"threshold": -20, "ratio": 3, "makeup": 3}))
        else:
            # Default: light enhancement
            effects.append(EffectParams(type="eq", params={"low": 1, "mid": 0, "high": 1}))
            effects.append(EffectParams(type="normalize"))

    return effects


@app.get("/proc_status/{job_id}")
async def get_proc_status(job_id: str):
    key = f"proc_{job_id}"
    if key not in jobs:
        raise HTTPException(404)
    return jobs[key]


@app.get("/audio/{file_id}")
async def get_audio(file_id: str):
    if file_id not in jobs:
        raise HTTPException(404)
    path = jobs[file_id]["audio_path"]
    if not Path(path).exists():
        raise HTTPException(404, "Audio file not found")
    return FileResponse(path, media_type="audio/wav")


@app.get("/stem/{file_id}/{stem_name}")
async def get_stem(file_id: str, stem_name: str):
    if file_id not in jobs:
        raise HTTPException(404)
    stems = jobs[file_id].get("stems", {})
    if stem_name not in stems:
        raise HTTPException(404, f"Stem '{stem_name}' not found")
    path = stems[stem_name]
    if not Path(path).exists():
        raise HTTPException(404)
    media = "audio/mpeg" if path.endswith(".mp3") else "audio/wav"
    return FileResponse(path, media_type=media)


@app.get("/processed/{job_id}")
async def get_processed(job_id: str):
    path = OUTPUT_DIR / f"{job_id}.wav"
    if not path.exists():
        raise HTTPException(404)
    return FileResponse(str(path), media_type="audio/wav")


@app.post("/apply_effect/{file_id}")
async def apply_effect_endpoint(file_id: str, effects: List[EffectParams]):
    """Apply effects directly to a file and return processed audio"""
    if file_id not in jobs:
        raise HTTPException(404)

    job_id = str(uuid.uuid4())
    src_path = jobs[file_id]["audio_path"]

    try:
        y, sr = librosa.load(src_path, sr=44100)
        if y.ndim > 1:
            y = y.mean(axis=0)

        for eff in effects:
            y = apply_effect(y, sr, eff)

        peak = np.max(np.abs(y))
        if peak > 0:
            y = y / peak * 0.9

        out_path = OUTPUT_DIR / f"{job_id}.wav"
        sf.write(str(out_path), y, sr)

        y_peaks = librosa.resample(y, orig_sr=sr, target_sr=8000)
        n_peaks = 200
        chunk = max(1, len(y_peaks) // n_peaks)
        peaks = [float(np.max(np.abs(y_peaks[i*chunk:(i+1)*chunk])))
                 for i in range(n_peaks)]
        max_p = max(peaks) if peaks else 1
        peaks = [p/max_p for p in peaks]

        return {
            "job_id": job_id,
            "duration": len(y) / sr,
            "peaks": peaks
        }
    except Exception as e:
        raise HTTPException(500, str(e))


@app.post("/mix")
async def mix_tracks(req: MixRequest):
    """Final mix of all tracks"""
    if not req.tracks:
        raise HTTPException(400, "No tracks")

    job_id = str(uuid.uuid4())

    try:
        TARGET_SR = 44100
        # Find max duration
        max_dur = 0
        track_data = []

        for track in req.tracks:
            # Resolve path
            path = track.stem_path
            if not Path(path).exists():
                # Try to find it
                for dir in [OUTPUT_DIR, UPLOAD_DIR, STEMS_DIR]:
                    candidate = dir / Path(path).name
                    if candidate.exists():
                        path = str(candidate)
                        break

            if not Path(path).exists():
                continue

            y, sr = librosa.load(path, sr=TARGET_SR)
            if y.ndim > 1:
                y = y.mean(axis=0)

            # Apply effects
            for eff in track.effects:
                y = apply_effect(y, sr, eff)

            # Volume
            y *= track.volume

            # Loop
            if track.loop and track.loop_count > 1:
                y = np.tile(y, track.loop_count)

            start_samples = int(track.start_time * TARGET_SR)
            total_samples = start_samples + len(y)
            max_dur = max(max_dur, total_samples)
            track_data.append((y, start_samples))

        if not track_data:
            raise HTTPException(400, "No valid tracks")

        # Mix
        mix = np.zeros(max_dur)
        for y, start in track_data:
            end = start + len(y)
            mix[start:end] += y

        # Normalize / loudnorm
        if req.normalize:
            peak = np.max(np.abs(mix))
            if peak > 0:
                mix = mix / peak * 0.92

        # Export
        wav_path = OUTPUT_DIR / f"{job_id}.wav"
        sf.write(str(wav_path), mix, TARGET_SR)

        if req.output_format == "mp3":
            mp3_path = OUTPUT_DIR / f"{job_id}.mp3"
            cmd = ["ffmpeg", "-i", str(wav_path),
                   "-codec:a", "libmp3lame", "-b:a", "320k",
                   "-af", "loudnorm=I=-14:LRA=11:TP=-1",
                   str(mp3_path), "-y", "-loglevel", "error"]
            subprocess.run(cmd, check=True)
            out_path = mp3_path
            media_type = "audio/mpeg"
        else:
            out_path = wav_path
            media_type = "audio/wav"

        return FileResponse(str(out_path), media_type=media_type,
                            filename=f"beatforge_mix_{job_id[:8]}.{req.output_format}")

    except Exception as e:
        raise HTTPException(500, str(e))


@app.delete("/file/{file_id}")
async def delete_file(file_id: str):
    if file_id in jobs:
        job = jobs[file_id]
        for p in [job.get("audio_path"), job.get("original_path")]:
            if p and Path(p).exists():
                Path(p).unlink(missing_ok=True)
        stem_dir = STEMS_DIR / file_id
        if stem_dir.exists():
            shutil.rmtree(stem_dir)
        del jobs[file_id]
    return {"status": "deleted"}


@app.get("/health")
async def health():
    return {"status": "ok", "version": "1.0.0"}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
