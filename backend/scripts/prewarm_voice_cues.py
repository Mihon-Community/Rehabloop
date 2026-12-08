"""Pre-warm the ElevenLabs cue cache: synthesize every whitelisted phrase once.

The cache is keyed by phrase + voice + model + output format, so a phrase is
synthesized at most once, ever. Re-running this script is free and is the
cheapest way to confirm the first live session has no synthesis stalls.

Usage:
    python scripts/prewarm_voice_cues.py            # synthesize missing phrases
    python scripts/prewarm_voice_cues.py --dry-run   # only report the cache

The ElevenLabs API key is read from the backend settings and is never printed.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.config import get_settings  # noqa: E402
from app.services.elevenlabs_tts import ElevenLabsTTS, looks_like_mp3  # noqa: E402
from app.services.voice_guidance import all_cue_ids, cue_text  # noqa: E402


def _valid_mp3(path: Path) -> bool:
    try:
        head = path.read_bytes()[:3]
    except OSError:
        return False
    return looks_like_mp3(head) and path.stat().st_size > 1024


async def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="report cache state without synthesizing anything",
    )
    args = parser.parse_args()

    settings = get_settings()
    tts = ElevenLabsTTS(settings)
    print(f"voice={tts.voice_id} model={tts.model_id}")
    print(f"cache={settings.voice_cache_dir} remaining_calls={tts.remaining_calls}")
    print(f"api_key_configured={bool(settings.elevenlabs_api_key)}")

    cue_ids = all_cue_ids()
    print(f"whitelist={len(cue_ids)} cues\n")

    before = tts.calls_used()
    synthesized = cached = failed = 0
    for cue_id in cue_ids:
        phrase = cue_text(cue_id)
        assert phrase is not None
        existing = tts.cached_path(phrase)
        if existing is not None and _valid_mp3(existing):
            cached += 1
            print(f"  cached  {cue_id:24s} {existing.stat().st_size:6d} bytes")
            continue
        if args.dry_run:
            print(f"  missing {cue_id:24s} (would synthesize)")
            continue
        path = await tts.synthesize(phrase)
        if path is None:
            failed += 1
            print(f"  FAILED  {cue_id:24s} (no key, cap reached, or provider error)")
        else:
            synthesized += 1
            print(f"  synths  {cue_id:24s} {path.stat().st_size:6d} bytes")

    after = tts.calls_used()
    print(
        f"\nsynthesized={synthesized} cached={cached} failed={failed} "
        f"api_calls={after - before} calls_used={after}/{tts.remaining_calls + after}"
    )
    if failed and not args.dry_run:
        print("Some cues were not cached; fix the key/network and re-run.", file=sys.stderr)
        return 1
    if not args.dry_run and after - before == 0 and synthesized == 0 and cached == len(cue_ids):
        print("Cache is complete; this run made 0 API calls.")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
