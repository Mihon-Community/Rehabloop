"""Unit tests for the deterministic voice cue selector and its phrase whitelist."""

from __future__ import annotations

import pytest
from app.services.nvidia_summary import DISALLOWED_CLAIMS
from app.services.voice_guidance import (
    CUE_COMPLETE,
    CUE_HOLD,
    CUE_LOWER,
    CUE_ONE_PERSON,
    CUE_START,
    CUE_STRAIGHTEN,
    CUE_VISIBILITY,
    MAX_REP_CUE,
    GuidanceFrame,
    VoiceCue,
    VoiceGuidanceSelector,
    all_cue_ids,
    cue_text,
    is_valid_cue_id,
    rep_cue_id,
)

ADVICE_GAP_MS = 2500


def frame(
    timestamp_ms: int,
    state: str,
    *,
    rep_count: int = 0,
    usable: bool = True,
    flags: tuple[str, ...] = (),
    simulated: bool = False,
) -> GuidanceFrame:
    return GuidanceFrame(
        timestamp_ms=timestamp_ms,
        rep_count=rep_count,
        state=state,
        usable=usable,
        quality_flags=flags,
        simulated=simulated,
    )


def timeline(reps: int, *, step: int = 200) -> list[tuple[int, str, int]]:
    """A clean-extension-like timeline: (timestamp, state, rep_count).

    One rep is extend -> hold -> return -> rest over 14 frames (~2.8 s at
    200 ms), matching ``clean_8_reps``. The rep count increments when the
    engine returns to rest, like the real state machine.
    """
    states = (
        "REST",
        "REST",
        "EXTENDING",
        "EXTENDING",
        "TARGET_HOLD",
        "TARGET_HOLD",
        "RETURNING",
        "RETURNING",
        "REST",
        "REST",
        "REST",
        "REST",
        "REST",
        "REST",
    )
    out: list[tuple[int, str, int]] = []
    timestamp = 0
    for rep in range(reps):
        for index, state in enumerate(states):
            out.append((timestamp, state, rep + 1 if index >= 12 else rep))
            timestamp += step
    return out


def run(
    selector: VoiceGuidanceSelector,
    states: list[str],
    *,
    step: int = 200,
    start: int = 0,
    rep_count: int = 0,
    usable: bool = True,
    flags: tuple[str, ...] = (),
    simulated: bool = False,
) -> list[VoiceCue]:
    cues: list[VoiceCue] = []
    for index, state in enumerate(states):
        cue = selector.advance(
            frame(
                start + index * step,
                state,
                rep_count=rep_count,
                usable=usable,
                flags=flags,
                simulated=simulated,
            )
        )
        if cue is not None:
            cues.append(cue)
    return cues


def hold_state(
    selector: VoiceGuidanceSelector,
    state: str,
    timestamp_ms: int,
    *,
    rep_count: int = 0,
    flags: tuple[str, ...] = (),
) -> VoiceCue | None:
    """Feed a state on two consecutive frames so the flicker guard is satisfied."""
    selector.advance(frame(timestamp_ms, state, rep_count=rep_count, flags=flags))
    return selector.advance(frame(timestamp_ms + 100, state, rep_count=rep_count, flags=flags))


def expect(cue: VoiceCue | None) -> VoiceCue:
    assert cue is not None
    return cue


# ---------------------------------------------------------------------------
# Phrase whitelist / safety
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("cue_id", all_cue_ids())
def test_every_phrase_is_non_empty_and_safe(cue_id: str) -> None:
    text = cue_text(cue_id)
    assert text is not None and text.strip()
    # The same filter applied to the NVIDIA summary provider output: no
    # diagnosis, treatment, recovery, progression, danger or injury language.
    assert not DISALLOWED_CLAIMS.search(text), f"{cue_id!r} phrase failed the filter: {text!r}"


def test_whitelist_is_bounded_and_deterministic() -> None:
    ids = all_cue_ids()
    assert len(ids) == len(set(ids))
    # 14 fixed ids: the original 7 knee cues plus 7 arm/stretch ids added for
    # the generalized exercises. The count is deliberate, not a cap.
    assert len(ids) == 14 + MAX_REP_CUE
    for cue_id in (
        "bend_arm",
        "raise_arm",
        "return_arm",
        "visibility_camera_arm",
        "bend_leg",
        "return_leg",
        "visibility_camera_leg",
    ):
        assert cue_id in ids
        assert is_valid_cue_id(cue_id)
    assert is_valid_cue_id(rep_cue_id(1))
    assert is_valid_cue_id(rep_cue_id(MAX_REP_CUE))
    assert not is_valid_cue_id(rep_cue_id(MAX_REP_CUE + 1))
    assert not is_valid_cue_id("rep_0")
    assert not is_valid_cue_id("")
    assert not is_valid_cue_id("../etc/passwd")
    assert not is_valid_cue_id("voice_cue/../../etc/passwd")
    assert not is_valid_cue_id("measurement")
    assert not is_valid_cue_id(rep_cue_id(1) + "x")


def test_rep_phrase_is_a_count_not_a_target() -> None:
    assert cue_text(rep_cue_id(4)) == "Rep 4"
    # No numeric target is ever invented: the phrase only repeats a count the
    # engine already produced.
    assert "target" not in (cue_text(rep_cue_id(4)) or "").lower()


# ---------------------------------------------------------------------------
# State transitions
# ---------------------------------------------------------------------------


def test_flicker_guard_delays_a_single_frame_state_change() -> None:
    # A single frame into EXTENDING must not speak: the engine can reject the
    # next frame (dropout) and the cue would be noise.
    selector = VoiceGuidanceSelector()
    assert selector.advance(frame(0, "REST")).cue_id == CUE_START
    assert selector.advance(frame(200, "EXTENDING")) is None
    assert selector.advance(frame(400, "EXTENDING")).cue_id == CUE_STRAIGHTEN


def test_start_only_fires_once() -> None:
    selector = VoiceGuidanceSelector()
    assert selector.advance(frame(0, "REST")).cue_id == CUE_START
    assert selector.advance(frame(200, "REST")) is None
    assert selector.advance(frame(400, "REST")) is None


def test_flickering_states_produce_only_the_start_cue() -> None:
    selector = VoiceGuidanceSelector(confirm_frames=3)
    states = ["EXTENDING", "REST", "EXTENDING", "REST", "EXTENDING", "REST"]
    cues = run(selector, states, step=200)
    assert [cue.cue_id for cue in cues] == [CUE_START]


def test_three_reps_rotate_through_form_cues_in_order() -> None:
    selector = VoiceGuidanceSelector(min_gap_ms=ADVICE_GAP_MS, cooldown_ms=20000)
    cues = [
        cue
        for timestamp, state, rep in timeline(3)
        if (cue := selector.advance(frame(timestamp, state, rep_count=rep))) is not None
    ]

    assert cues[0].cue_id == CUE_START
    form_cues = [cue.cue_id for cue in cues if cue.is_form]
    assert form_cues[:3] == [CUE_STRAIGHTEN, CUE_HOLD, CUE_LOWER]
    # Advice cues are never closer together than the configured minimum gap.
    advice = [cue for cue in cues if cue.is_advice]
    for previous, current in zip(advice, advice[1:], strict=False):
        assert current.timestamp_ms - previous.timestamp_ms >= ADVICE_GAP_MS
    # Rep cues are counts, never advice, but must also be spaced.
    reps = [cue for cue in cues if cue.is_rep]
    for previous, current in zip(reps, reps[1:], strict=False):
        assert current.timestamp_ms - previous.timestamp_ms >= ADVICE_GAP_MS


def test_a_rep_that_never_held_is_not_told_to_hold() -> None:
    selector = VoiceGuidanceSelector()
    cues: list[VoiceCue] = []

    def take(cue: VoiceCue | None) -> None:
        if cue is not None:
            cues.append(cue)

    # Rep 0 asks for "straighten"; it only reaches EXTENDING and never holds.
    take(selector.advance(frame(0, "REST")))
    take(selector.advance(frame(200, "EXTENDING")))
    take(selector.advance(frame(400, "EXTENDING")))
    assert selector.last_cue is not None and selector.last_cue.cue_id == CUE_STRAIGHTEN
    # Rep 1 is asked to "hold" but the frames never reach the target range.
    take(selector.advance(frame(1000, "REST", rep_count=1)))
    take(selector.advance(frame(1200, "EXTENDING", rep_count=1)))
    take(selector.advance(frame(1400, "EXTENDING", rep_count=1)))
    assert CUE_HOLD not in [cue.cue_id for cue in cues]
    assert selector.last_cue is not None and selector.last_cue.cue_id == rep_cue_id(1)


# ---------------------------------------------------------------------------
# Repetition cues
# ---------------------------------------------------------------------------


def test_rep_cues_count_one_to_eight_in_order() -> None:
    selector = VoiceGuidanceSelector()
    cues = [
        cue
        for rep in range(1, 9)
        if (cue := selector.advance(frame(1000 * rep, "REST", rep_count=rep))) is not None
    ]
    assert [cue.cue_id for cue in cues] == [rep_cue_id(index) for index in range(1, 9)]
    assert [cue.text for cue in cues] == [f"Rep {index}" for index in range(1, 9)]


def test_rep_cue_always_wins_over_form_cue_on_the_same_frame() -> None:
    selector = VoiceGuidanceSelector()
    run(selector, ["REST", "REST", "EXTENDING", "EXTENDING"])
    form = selector.last_cue
    assert form is not None and form.cue_id == CUE_STRAIGHTEN
    cue = selector.advance(frame(1000, "REST", rep_count=1))
    assert cue is not None
    assert cue.cue_id == rep_cue_id(1)
    assert cue.is_rep


def test_rep_count_above_the_bound_does_not_speak() -> None:
    selector = VoiceGuidanceSelector(max_rep_cue=3)
    assert selector.advance(frame(0, "REST")).cue_id == CUE_START
    assert selector.advance(frame(100, "REST", rep_count=4)) is None
    assert selector.last_cue is not None and selector.last_cue.cue_id == CUE_START


def test_rep_cue_is_never_suppressed_by_the_advice_debounce() -> None:
    selector = VoiceGuidanceSelector(min_gap_ms=60_000)
    selector.advance(frame(0, "REST"))
    selector.advance(frame(100, "EXTENDING"))
    first = selector.advance(frame(200, "REST", rep_count=1))
    second = selector.advance(frame(300, "REST", rep_count=2))
    assert first is not None and first.cue_id == rep_cue_id(1)
    assert second is not None and second.cue_id == rep_cue_id(2)


# ---------------------------------------------------------------------------
# Camera / quality cues
# ---------------------------------------------------------------------------


def test_low_confidence_gives_the_visibility_cue_once() -> None:
    selector = VoiceGuidanceSelector()
    selector.advance(frame(0, "REST"))
    selector.advance(frame(200, "REST"))
    assert (
        selector.advance(frame(400, "INVALID", flags=("LANDMARK_CONFIDENCE_LOW",))) is None
    )  # single frame: flicker guard
    cue = selector.advance(frame(600, "INVALID", flags=("LANDMARK_CONFIDENCE_LOW",)))
    assert cue is not None and cue.cue_id == CUE_VISIBILITY
    assert "can't see your leg" in cue.text
    # It does not repeat while the condition persists inside the cooldown.
    assert selector.advance(frame(800, "INVALID", flags=("LANDMARKS_MISSING",))) is None


def test_two_people_gives_the_one_person_cue() -> None:
    selector = VoiceGuidanceSelector()
    selector.advance(frame(0, "REST"))
    selector.advance(frame(200, "REST"))
    assert (
        selector.advance(
            frame(400, "INVALID", flags=("PERSON_COUNT_NOT_ONE", "LANDMARK_CONFIDENCE_LOW"))
        )
        is None
    )
    cue = selector.advance(
        frame(600, "INVALID", flags=("PERSON_COUNT_NOT_ONE", "LANDMARK_CONFIDENCE_LOW"))
    )
    assert cue is not None and cue.cue_id == CUE_ONE_PERSON
    assert "one person" in cue.text


def test_one_person_wins_over_visibility_on_the_same_frame() -> None:
    selector = VoiceGuidanceSelector()
    selector.advance(frame(0, "REST"))
    selector.advance(frame(200, "REST"))
    assert (
        selector.advance(
            frame(400, "INVALID", flags=("PERSON_COUNT_NOT_ONE", "LANDMARK_CONFIDENCE_LOW"))
        )
        is None
    )
    cue = selector.advance(
        frame(600, "INVALID", flags=("PERSON_COUNT_NOT_ONE", "LANDMARK_CONFIDENCE_LOW"))
    )
    assert cue is not None and cue.cue_id == CUE_ONE_PERSON


# ---------------------------------------------------------------------------
# Debounce and noisy input
# ---------------------------------------------------------------------------


def test_minimum_gap_gates_advice_cues() -> None:
    selector = VoiceGuidanceSelector(min_gap_ms=ADVICE_GAP_MS)
    assert expect(selector.advance(frame(0, "REST"))).cue_id == CUE_START
    assert expect(hold_state(selector, "EXTENDING", 200)).cue_id == CUE_STRAIGHTEN
    # The rep count wins and no form cue is spoken for the same frame.
    assert expect(selector.advance(frame(1000, "REST", rep_count=1))).cue_id == rep_cue_id(1)
    assert hold_state(selector, "TARGET_HOLD", 1200, rep_count=1) is None
    assert hold_state(selector, "RETURNING", 2400, rep_count=1) is None
    # Outside the gap the rotation moves on to the next form cue.
    assert expect(hold_state(selector, "TARGET_HOLD", 4000, rep_count=1)).cue_id == CUE_HOLD


def test_flickering_states_never_speak() -> None:
    selector = VoiceGuidanceSelector(confirm_frames=3)
    states = ["REST", "EXTENDING", "REST", "EXTENDING", "REST", "EXTENDING"]
    cues = run(selector, states, step=200)
    assert [cue.cue_id for cue in cues] == [CUE_START]


def test_noisy_input_never_produces_back_to_back_cues() -> None:
    selector = VoiceGuidanceSelector(min_gap_ms=ADVICE_GAP_MS, cooldown_ms=20000)
    states = [
        "REST",
        "REST",
        "EXTENDING",
        "EXTENDING",
        "REST",
        "REST",
        "TARGET_HOLD",
        "TARGET_HOLD",
        "INVALID",
        "INVALID",
        "REST",
        "REST",
        "EXTENDING",
        "EXTENDING",
        "RETURNING",
        "RETURNING",
        "REST",
        "REST",
        "EXTENDING",
        "EXTENDING",
    ]
    cues = run(selector, states, step=200)
    advice = [cue for cue in cues if cue.is_advice]
    for previous, current in zip(advice, advice[1:], strict=False):
        assert current.timestamp_ms - previous.timestamp_ms >= ADVICE_GAP_MS
    # No cue repeated inside the cooldown window.
    seen: dict[str, int] = {}
    for cue in cues:
        if cue.cue_id in seen:
            assert cue.timestamp_ms - seen[cue.cue_id] >= 20000
        seen[cue.cue_id] = cue.timestamp_ms


# ---------------------------------------------------------------------------
# Session complete
# ---------------------------------------------------------------------------


def test_complete_emits_one_session_complete_cue() -> None:
    selector = VoiceGuidanceSelector()
    assert selector.advance(frame(0, "REST")).cue_id == CUE_START
    first = selector.complete(5000, simulated=True)
    second = selector.complete(6000, simulated=True)
    assert first is not None and first.cue_id == CUE_COMPLETE
    assert second is None
    assert first.simulated is True


def test_complete_is_never_swallowed_by_the_debounce() -> None:
    selector = VoiceGuidanceSelector(min_gap_ms=60_000)
    run(selector, ["REST", "REST", "EXTENDING", "EXTENDING"], step=200)
    assert selector.complete(10_000) is not None
