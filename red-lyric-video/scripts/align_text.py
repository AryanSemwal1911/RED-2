#!/usr/bin/env python3
"""
Align PLAIN lyrics (no timestamps) to the song with CTC forced alignment.

The text is exactly what is in song.txt (nothing is re-transcribed); the wav2vec2 aligner from
WhisperX only decides WHEN each word is sung. Works over the whole song in 20 s windows
(so memory stays small), then a Viterbi pass places every word in order.

Writes phrases.json + word-timestamps.json. Never prints lyric text.
"""
import argparse, json, re, sys, unicodedata
import numpy as np

HOP = 0.02            # wav2vec2 frame = 20 ms
WIN, STEP = 20.0, 19.0
DEVANAGARI = re.compile(r"[\u0900-\u097F]")


def read_lines(path):
    out = []
    for raw in open(path, encoding="utf-8-sig"):
        line = unicodedata.normalize("NFC", re.sub(r"\s+", " ", raw).strip())
        if line and not (line.startswith("[") and line.endswith("]")):   # [Chorus] etc. are not sung
            out.append(line)
    return out


def ctc_viterbi(logp, tokens, blank):
    """logp (T,C) log-probs, tokens list[int]. Returns extended-CTC state index per frame."""
    T, N = logp.shape[0], len(tokens)
    S = 2 * N + 1
    if T < N:
        raise ValueError("audio too short for this text")
    ext = np.full(S, blank, dtype=np.int64)
    ext[1::2] = tokens
    neg = -1e30
    skip_ok = np.zeros(S, dtype=bool)
    if S > 2:
        skip_ok[2:] = (ext[2:] != blank) & (ext[2:] != ext[:-2])
    dp = np.full(S, neg)
    dp[0] = logp[0, blank]
    dp[1] = logp[0, ext[1]]
    back = np.zeros((T, S), dtype=np.uint8)
    for t in range(1, T):
        b = np.concatenate(([neg], dp[:-1]))
        c = np.concatenate(([neg, neg], dp[:-2]))
        c = np.where(skip_ok, c, neg)
        best, choice = dp, np.zeros(S, dtype=np.uint8)
        m = b > best
        best = np.where(m, b, best); choice[m] = 1
        m = c > best
        best = np.where(m, c, best); choice[m] = 2
        dp = best + logp[t, ext]
        back[t] = choice
    s = S - 1 if dp[S - 1] >= dp[S - 2] else S - 2
    path = np.empty(T, dtype=np.int64)
    for t in range(T - 1, -1, -1):
        path[t] = s
        s -= int(back[t, s])
    return path


def align_words(logp, words, dictionary, blank):
    """words: list[str]. Returns [(start, end) or None] per word, in seconds."""
    delim = dictionary.get("|", dictionary.get(" "))
    tokens, owner = [], []          # owner: word index, or -1 for delimiter
    for wi, w in enumerate(words):
        if wi and delim is not None:
            tokens.append(delim); owner.append(-1)
        for ch in w.lower():
            idx = dictionary.get(ch)
            if idx is not None and idx != blank:
                tokens.append(idx); owner.append(wi)
    if not tokens:
        return [None] * len(words)
    path = ctc_viterbi(logp, tokens, blank)
    spans = {}
    for t, s in enumerate(path):
        if s % 2 == 1:
            k = (s - 1) // 2
            lo, hi = spans.get(k, (t, t))
            spans[k] = (min(lo, t), max(hi, t))
    res = [None] * len(words)
    for k, wi in enumerate(owner):
        if wi < 0 or k not in spans:
            continue
        lo, hi = spans[k]
        cur = res[wi]
        res[wi] = (lo, hi) if cur is None else (min(cur[0], lo), max(cur[1], hi))
    return [None if r is None else (r[0] * HOP, (r[1] + 1) * HOP) for r in res]


def interpolate(times, total):
    """Fill gaps (words made only of characters the model lacks) between known neighbours."""
    n = len(times)
    known = [i for i, t in enumerate(times) if t is not None]
    if not known:
        step = total / max(n, 1)
        return [(i * step, (i + 1) * step) for i in range(n)]
    out = list(times)
    for i in range(n):
        if out[i] is not None:
            continue
        lo = max((k for k in known if k < i), default=None)
        hi = min((k for k in known if k > i), default=None)
        a = times[lo][1] if lo is not None else 0.0
        b = times[hi][0] if hi is not None else a + 0.4
        first = (lo if lo is not None else -1) + 1
        last = (hi if hi is not None else n) - 1
        gap_n = last - first + 1
        w = (b - a) / max(gap_n, 1)
        out[i] = (a + (i - first) * w, a + (i - first + 1) * w)
    return out


def build_outputs(lines, times):
    """CTC gives spiky word spans; stretch each word to the next word's start (or a short tail)
    so the karaoke wipe is continuous inside a line."""
    flat = []
    for pid, line in enumerate(lines):
        for w in line.split(" "):
            flat.append((pid, w))
    starts = [t[0] for t in times]
    ends = []
    for i, (s, e) in enumerate(times):
        nxt = starts[i + 1] if i + 1 < len(times) and flat[i + 1][0] == flat[i][0] else None
        if nxt is not None and nxt - e <= 0.6:
            ends.append(max(e, nxt))
        else:
            ends.append(e + (0.25 if nxt is not None else 0.3))
    phrases, words = [], []
    for pid, line in enumerate(lines):
        idx = [i for i, (p, _) in enumerate(flat) if p == pid]
        phrases.append({"id": pid, "text": line, "start": round(starts[idx[0]], 3), "end": round(ends[idx[-1]], 3)})
        prev_end = starts[idx[0]]
        for i in idx:
            s_ = max(starts[i], prev_end); e_ = max(ends[i], s_ + 0.06); prev_end = e_
            words.append({"id": len(words), "word": flat[i][1], "start": round(s_, 3), "end": round(e_, 3),
                          "phraseId": pid, "source": "ctc"})
    return phrases, words


def whisperx_emissions(audio, model, metadata, device):
    import torch
    sr = 16000
    total = len(audio)
    n_win = max(1, int(np.ceil(max(0.0, total / sr - WIN) / STEP)) + 1)
    ov = int(round((WIN - STEP) / HOP))
    parts = []
    for k in range(n_win):
        a = int(k * STEP * sr); b = min(total, a + int(WIN * sr))
        chunk = torch.from_numpy(np.asarray(audio[a:b], dtype=np.float32))[None].to(device)
        with torch.inference_mode():
            if metadata["type"] == "torchaudio":
                em, _ = model(chunk)
            else:
                em = model(chunk).logits
            em = torch.log_softmax(em, dim=-1)[0].cpu().numpy()
        lo = 0 if k == 0 else ov // 2
        hi = em.shape[0] if k == n_win - 1 else em.shape[0] - ov // 2
        parts.append(em[lo:hi])
        print(f"[align] audio window {k + 1}/{n_win}", flush=True)
    return np.concatenate(parts, axis=0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--lyrics", required=True)
    ap.add_argument("--out", required=True, help="output dir for phrases.json / word-timestamps.json")
    ap.add_argument("--lang", default="auto")
    ap.add_argument("--device", default="auto")
    args = ap.parse_args()

    import whisperx
    lines = read_lines(args.lyrics)
    if not lines:
        print("[align] lyrics file is empty"); sys.exit(1)
    words = [w for l in lines for w in l.split(" ")]

    device = args.device
    if device == "auto":
        try:
            import torch
            device = "cuda" if torch.cuda.is_available() else "cpu"
        except Exception:
            device = "cpu"
    lang = args.lang
    if lang == "auto":
        lang = "hi" if any(DEVANAGARI.search(l) for l in lines) else "en"
    print(f"[align] {len(lines)} lines, {len(words)} words, language={lang}, device={device}", flush=True)

    audio = whisperx.load_audio(args.audio)
    duration = len(audio) / 16000.0
    model, metadata = whisperx.load_align_model(language_code=lang, device=device)
    dictionary = {c.lower(): i for c, i in metadata["dictionary"].items()}
    blank = next((i for c, i in dictionary.items() if c in ("[pad]", "<pad>")), 0)

    emission = whisperx_emissions(audio, model, metadata, device)
    raw = align_words(emission, words, dictionary, blank)
    missing = sum(1 for r in raw if r is None)
    times = interpolate(raw, duration)
    phrases, wlist = build_outputs(lines, times)

    import os
    os.makedirs(args.out, exist_ok=True)
    json.dump(phrases, open(os.path.join(args.out, "phrases.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    json.dump(wlist, open(os.path.join(args.out, "word-timestamps.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    long_lines = sum(1 for p in phrases if p["end"] - p["start"] > 12)
    print(f"[align] done. words without model characters (interpolated): {missing}; suspiciously long lines: {long_lines}", flush=True)


if __name__ == "__main__":
    try:
        main()
    except ImportError as e:
        print(f"[align] WhisperX is not installed: {e}", flush=True)
        sys.exit(2)
