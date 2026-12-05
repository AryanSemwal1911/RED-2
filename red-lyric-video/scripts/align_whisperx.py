#!/usr/bin/env python3
"""
Refine word timings with WhisperX forced alignment.

The lyric TEXT comes from the LRC-derived phrases.json (not from ASR), so the words are exactly
what the LRC says. WhisperX's wav2vec2 aligner only decides *when* each word is sung.
Phrases that cannot be aligned reliably keep their even-split timings.

Usage: align_whisperx.py --audio a.mp3 --phrases phrases.json --words word-timestamps.json
Never prints lyric text.
"""
import argparse, json, re, sys

DEVANAGARI = re.compile(r"[\u0900-\u097F]")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--phrases", required=True)
    ap.add_argument("--words", required=True, help="even-split words JSON; overwritten in place")
    ap.add_argument("--lang", default="auto", help="auto | hi | en | ...")
    ap.add_argument("--device", default="auto")
    ap.add_argument("--pad-before", type=float, default=0.25)
    ap.add_argument("--pad-after", type=float, default=0.40)
    args = ap.parse_args()

    import whisperx  # noqa: E402  (imported late so a missing install gives a clean error)

    phrases = json.load(open(args.phrases, encoding="utf-8"))
    fallback = json.load(open(args.words, encoding="utf-8"))

    device = args.device
    if device == "auto":
        try:
            import torch
            device = "cuda" if torch.cuda.is_available() else "cpu"
        except Exception:
            device = "cpu"

    lang = args.lang
    if lang == "auto":
        lang = "hi" if any(DEVANAGARI.search(p["text"]) for p in phrases) else "en"
    print(f"[whisperx] device={device} align-language={lang}", flush=True)

    audio = whisperx.load_audio(args.audio)
    duration = len(audio) / 16000.0
    model, metadata = whisperx.load_align_model(language_code=lang, device=device)

    segments = [
        {
            "text": p["text"],
            "start": max(0.0, p["start"] - args.pad_before),
            "end": min(duration, p["end"] + args.pad_after),
        }
        for p in phrases
    ]
    result = whisperx.align(segments, model, metadata, audio, device, return_char_alignments=False)
    aligned = result.get("segments", [])
    if len(aligned) != len(phrases):
        print(f"[whisperx] segment count mismatch ({len(aligned)} vs {len(phrases)}); keeping even timings", flush=True)
        sys.exit(3)

    by_phrase = {}
    for w in fallback:
        by_phrase.setdefault(w["phraseId"], []).append(w)

    out, n_aligned, n_fallback = [], 0, 0
    prev_end = 0.0
    for p, seg in zip(phrases, aligned):
        base = by_phrase.get(p["id"], [])
        got = seg.get("words", []) or []
        usable = (
            len(got) == len(base)
            and len(base) > 0
            and sum(1 for g in got if "start" in g and "end" in g) >= max(1, int(0.6 * len(base)))
        )
        if not usable:
            out.extend(base)
            n_fallback += 1
            continue

        starts = [g.get("start") for g in got]
        ends = [g.get("end") for g in got]
        # interpolate words that WhisperX could not time (digits, symbols, noise)
        for arr, default in ((starts, p["start"]), (ends, p["end"])):
            known = [i for i, v in enumerate(arr) if v is not None]
            for i, v in enumerate(arr):
                if v is None:
                    lo = max((k for k in known if k < i), default=None)
                    hi = min((k for k in known if k > i), default=None)
                    if lo is not None and hi is not None:
                        arr[i] = arr[lo] + (arr[hi] - arr[lo]) * (i - lo) / (hi - lo)
                    elif lo is not None:
                        arr[i] = arr[lo]
                    elif hi is not None:
                        arr[i] = arr[hi]
                    else:
                        arr[i] = default

        # enforce monotonic, non-overlapping, sane durations; reject wild results
        lo_bound, hi_bound = p["start"] - 1.0, p["end"] + 1.0
        ok = all(lo_bound <= s <= hi_bound and lo_bound <= e <= hi_bound for s, e in zip(starts, ends))
        if not ok:
            out.extend(base)
            n_fallback += 1
            continue
        for i, b in enumerate(base):
            s = max(starts[i], prev_end)
            e = max(ends[i], s + 0.05)
            out.append({**b, "start": round(s, 3), "end": round(e, 3), "source": "whisperx"})
            prev_end = e
        n_aligned += 1

    for i, w in enumerate(out):
        w["id"] = i
    json.dump(out, open(args.words, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(f"[whisperx] aligned phrases: {n_aligned}, kept even timing: {n_fallback}", flush=True)


if __name__ == "__main__":
    try:
        main()
    except ImportError as e:
        print(f"[whisperx] not available: {e}", flush=True)
        sys.exit(2)
