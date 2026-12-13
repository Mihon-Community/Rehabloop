"""Deterministic, non-LLM voice cue selection for live knee-extension sessions.

The selector consumes one engine result per frame and emits at most one cue per
state change. It contains no language model and no angle thresholds of its own:
angle bands and the rep count come entirely from the clinician-supplied
``RepConfig`` used by the movement engine.

Wording policy (AGENTS.md): neutral movement instructions only. No praise that
implies improvement or recovery, no diagnosis, no injury/danger/clinical-status
language, no treatment advice, and no invented numeric targets. Every phrase in
``PHRASES`` is checked against ``nvidia_summary.DISALLOWED_CLAIMS`` by a test.

Debounce
--------
``min_gap_ms`` is the minimum gap between advice cues (straighten / hold / lower
and the camera cues). Rep-count cues and the session-complete cue are deliberately
exempt: a rep count is a factual count the patient is told once, and the
session-ending cue must not be swallowed by the debounce. Exempting them is not
cosmetic - the clean fixture completes a rep every ~2.8 s, so eight rep cues plus
three form cues cannot all sit 2.5 s apart in a 22 s session. Form cues are
additionally capped at one per rep and rotate straighten -> hold -> lower so all
three are actually delivered at that cadence instead of the first one drowning
out the other two.

A state or quality change must be seen on ``confirm_frames`` consecutive frames
before a cue is spoken, so a single-frame flicker never makes a sound.
"""

from __future__ import annotations

from collections import deque
from collections.abc import Iterable
from dataclasses import dataclass

# Fixed cue IDs and their fixed phrases. Nothing else is ever sent to TTS.
CUE_START = "start_position"
CUE_STRAIGHTEN = "straighten_knee"
CUE_HOLD = "hold"
CUE_LOWER = "lower_slowly"
CUE_VISIBILITY = "visibility_camera"
CUE_ONE_PERSON = "one_person"
CUE_COMPLETE = "session_complete"
# Arm and stretch cue ids. The catalog owns which ids each exercise uses.
CUE_BEND_ARM = "bend_arm"
CUE_RAISE_ARM = "raise_arm"
CUE_RETURN_ARM = "return_arm"
CUE_VISIBILITY_ARM = "visibility_camera_arm"
CUE_BEND_LEG = "bend_leg"
CUE_RETURN_LEG = "return_leg"
CUE_VISIBILITY_LEG = "visibility_camera_leg"

REP_CUE_PREFIX = "rep_"
MAX_REP_CUE = 12

PHRASES: dict[str, str] = {
    CUE_START: "Get into position.",
    CUE_STRAIGHTEN: "Slowly straighten your knee.",
    CUE_HOLD: "Hold.",
    CUE_LOWER: "Now lower slowly.",
    CUE_VISIBILITY: "I can't see your leg clearly, please adjust the camera.",
    CUE_ONE_PERSON: "Please keep only one person in the camera.",
    CUE_COMPLETE: "Session complete.",
    CUE_BEND_ARM: "Slowly bend your elbow.",
    CUE_RAISE_ARM: "Slowly raise your arm.",
    CUE_RETURN_ARM: "Slowly lower your arm.",
    CUE_VISIBILITY_ARM: "I can't see your arm clearly, please adjust the camera.",
    CUE_BEND_LEG: "Slowly bend your leg.",
    CUE_RETURN_LEG: "Slowly lower your leg.",
    CUE_VISIBILITY_LEG: "I can't see your leg clearly, please adjust the camera.",
}

# One form cue per rep, rotated by rep number so straighten/hold/lower are all
# actually delivered at a ~2.8 s rep cadence instead of the first one drowning
# out the other two. The state the rep reached still gates it: a rep that never
# held cannot be told to hold.
_FORM_PRIORITY: tuple[str, ...] = (CUE_STRAIGHTEN, CUE_HOLD, CUE_LOWER)
_FORM_STATES: tuple[str, ...] = ("EXTENDING", "TARGET_HOLD", "RETURNING")
_FORM_CUE_IDS: tuple[str, ...] = _FORM_PRIORITY + (
    CUE_BEND_ARM,
    CUE_RAISE_ARM,
    CUE_RETURN_ARM,
    CUE_BEND_LEG,
    CUE_RETURN_LEG,
)

_STATE_FORM_CUE: dict[str, str] = {
    "EXTENDING": CUE_STRAIGHTEN,
    "TARGET_HOLD": CUE_HOLD,
    "RETURNING": CUE_LOWER,
}

_PERSON_COUNT_FLAGS = frozenset({"PERSON_COUNT_NOT_ONE"})
_VISIBILITY_FLAGS = frozenset(
    {
        "LANDMARK_CONFIDENCE_LOW",
        "REQUIRED_LANDMARK_MISSING",
        "LANDMARKS_MISSING",
        "PROJECTED_ANGLE_UNAVAILABLE",
        "MEASUREMENT_UNAVAILABLE",
        "LANDMARK_DISCONTINUITY",
        "TEMPORAL_GAP",
    }
)


def rep_phrase(rep_index: int) -> str:
    """The fixed spoken phrase for a counted repetition number."""
    return f"Rep {rep_index}"


def rep_cue_id(rep_index: int) -> str:
    return f"{REP_CUE_PREFIX}{rep_index}"


def cue_text(cue_id: str) -> str | None:
    """The fixed phrase for a whitelisted cue id, else None.

    This is the only source of text that may ever reach the TTS provider, and it
    is also the whitelist the audio route uses to reject unknown ids.
    """
    if cue_id.startswith(REP_CUE_PREFIX):
        suffix = cue_id[len(REP_CUE_PREFIX) :]
        if suffix.isascii() and suffix.isdigit():
            index = int(suffix)
            if 1 <= index <= MAX_REP_CUE:
                return rep_phrase(index)
        return None
    return PHRASES.get(cue_id)


def is_valid_cue_id(cue_id: str) -> bool:
    return cue_text(cue_id) is not None


def all_cue_ids() -> tuple[str, ...]:
    """Every whitelisted cue id, in a stable order."""
    base = (
        CUE_START,
        CUE_STRAIGHTEN,
        CUE_HOLD,
        CUE_LOWER,
        CUE_VISIBILITY,
        CUE_ONE_PERSON,
        CUE_COMPLETE,
        CUE_BEND_ARM,
        CUE_RAISE_ARM,
        CUE_RETURN_ARM,
        CUE_VISIBILITY_ARM,
        CUE_BEND_LEG,
        CUE_RETURN_LEG,
        CUE_VISIBILITY_LEG,
    )
    return tuple([*base, *[rep_cue_id(index) for index in range(1, MAX_REP_CUE + 1)]])


@dataclass(frozen=True)
class GuidanceFrame:
    """One engine result, reduced to the fields the cue selector may use.

    Landmarks, angles-as-text, frames and session identifiers are deliberately
    not part of this type: the selector cannot leak them into a phrase.
    """

    timestamp_ms: int
    rep_count: int
    state: str
    usable: bool = True
    quality_flags: tuple[str, ...] = ()
    simulated: bool = False


@dataclass(frozen=True)
class VoiceCue:
    cue_id: str
    text: str
    sequence: int
    timestamp_ms: int
    simulated: bool

    @property
    def is_rep(self) -> bool:
        return self.cue_id.startswith(REP_CUE_PREFIX)

    @property
    def is_form(self) -> bool:
        return self.cue_id in _FORM_CUE_IDS

    @property
    def is_advice(self) -> bool:
        """A cue subject to the minimum-gap debounce (form and camera cues)."""
        return self.is_form or self.cue_id in (CUE_VISIBILITY, CUE_ONE_PERSON)


@dataclass(frozen=True)
class _Signature:
    """The frames fields whose flicker must be ignored."""

    state: str
    usable: bool
    camera: bool


def _signature(frame: GuidanceFrame) -> _Signature:
    flags = set(frame.quality_flags)
    camera = bool(_PERSON_COUNT_FLAGS & flags or _VISIBILITY_FLAGS & flags)
    return _Signature(state=frame.state, usable=frame.usable, camera=camera)


class VoiceGuidanceSelector:
    """Turn a stream of engine results into at most one cue per state change."""

    def __init__(
        self,
        *,
        min_gap_ms: int = 2500,
        cooldown_ms: int = 20000,
        confirm_frames: int = 2,
        max_rep_cue: int = MAX_REP_CUE,
        form_cues: dict[str, str] | None = None,
        visibility_cue_id: str | None = None,
    ) -> None:
        if min_gap_ms < 0 or cooldown_ms < 0:
            raise ValueError("debounce timings must be non-negative")
        if confirm_frames < 1:
            raise ValueError("confirm_frames must be at least 1")
        if not 1 <= max_rep_cue <= MAX_REP_CUE:
            raise ValueError(f"max_rep_cue must be within 1..{MAX_REP_CUE}")
        self._min_gap_ms = min_gap_ms
        self._cooldown_ms = cooldown_ms
        self._confirm = confirm_frames
        self._max_rep_cue = max_rep_cue
        self._form_cues = form_cues or _STATE_FORM_CUE
        self._visibility_cue_id = visibility_cue_id or CUE_VISIBILITY
        self._frames: deque[GuidanceFrame] = deque(maxlen=confirm_frames)
        self._last: VoiceCue | None = None
        self._last_advice_ms: int | None = None
        self._last_form_ms: int | None = None
        self._last_at: dict[str, int] = {}
        self._last_rep_count = 0
        self._started = False
        self._form_cue_for_rep: int | None = None
        self._sequence = 0

    @property
    def last_cue(self) -> VoiceCue | None:
        return self._last

    def advance(self, frame: GuidanceFrame) -> VoiceCue | None:
        """Feed the next engine result; return the one cue it warrants, if any."""
        self._frames.append(frame)
        first = not self._started
        self._started = True

        # Rep counts are never flicker: the engine only increments on a finished
        # rep. They always win over any form cue on the same frame, including on
        # the first frame when a stream resumes mid-rep.
        if frame.rep_count > self._last_rep_count:
            self._last_rep_count = frame.rep_count
            cue = self._rep_cue(frame)
            if cue is not None:
                self._last = cue
                return cue

        if first:
            return self._emit(CUE_START, frame)

        if len(self._frames) < self._confirm or not self._stable():
            return None

        cue = self._advice_cue(frame)
        if cue is None or not self._debounced(cue, frame):
            return None
        return self._emit(cue.cue_id, frame, deferred=True)

    def complete(self, timestamp_ms: int, *, simulated: bool = False) -> VoiceCue | None:
        """The session-complete cue, emitted once and never swallowed by debounce."""
        cue = self._make(
            CUE_COMPLETE,
            GuidanceFrame(
                timestamp_ms=timestamp_ms,
                rep_count=self._last_rep_count,
                state="REST",
                simulated=simulated,
            ),
        )
        if self._last is not None and cue.cue_id == self._last.cue_id:
            return None
        self._last = cue
        return cue

    # -- internals ---------------------------------------------------------

    def _rep_cue(self, frame: GuidanceFrame) -> VoiceCue | None:
        if frame.rep_count > self._max_rep_cue:
            return None
        return self._make(rep_cue_id(frame.rep_count), frame)

    def _advice_cue(self, frame: GuidanceFrame) -> VoiceCue | None:
        flags = set(frame.quality_flags)
        if _PERSON_COUNT_FLAGS & flags:
            return self._make(CUE_ONE_PERSON, frame)
        if not frame.usable or _VISIBILITY_FLAGS & flags:
            return self._make(self._visibility_cue_id, frame)

        # At most one form cue per rep, and only for the phase the rep is
        # currently in, rotated by rep number so straighten/hold/lower are all
        # actually delivered at a ~2.8 s rep cadence. The cue always describes
        # the movement being made right now: a rep that never held cannot be
        # told to hold, and RETURNING is never told to straighten.
        if self._form_cue_for_rep == frame.rep_count:
            return None
        current = self._form_cues.get(frame.state)
        if current is None:
            return None
        if current != self._form_cues.get(_FORM_STATES[frame.rep_count % len(_FORM_STATES)]):
            return None
        return self._make(current, frame)

    def _debounced(self, cue: VoiceCue, frame: GuidanceFrame) -> bool:
        """Apply the debounce/cooldown rules.

        - No cue id repeats within the cooldown window (so a quality warning
          cannot spam).
        - Movement-form cues are spaced by the minimum gap, so the patient is
          not talked over mid-rep.
        - Rep-count and quality/visibility cues are not gap-limited: a rep is a
          counted fact and a visibility warning is time-critical (dropping "I
          can't see your leg" behind a 2.5 s movement cue would leave the
          patient moving with a bad camera). Both are still cooldown-limited
          per cue id above.
        """
        now = frame.timestamp_ms
        last_at = self._last_at.get(cue.cue_id)
        if last_at is not None and now - last_at < self._cooldown_ms:
            return False
        if cue.is_form and self._last_form_ms is not None:
            if now - self._last_form_ms < self._min_gap_ms:
                return False
        return True

    def _emit(
        self,
        cue_id: str,
        frame: GuidanceFrame,
        *,
        deferred: bool = False,
    ) -> VoiceCue:
        cue = self._make(cue_id, frame)
        self._last = cue
        self._last_at[cue.cue_id] = frame.timestamp_ms
        if deferred:
            self._last_advice_ms = frame.timestamp_ms
            if cue.is_form:
                self._last_form_ms = frame.timestamp_ms
            self._last_advice_ms = frame.timestamp_ms
            if cue.is_form:
                # Latch only once the cue is actually emitted: a cue the
                # debounce rejects must not consume the rep's one form cue.
                self._form_cue_for_rep = frame.rep_count
        return cue

    def _make(self, cue_id: str, frame: GuidanceFrame) -> VoiceCue:
        text = cue_text(cue_id)
        if text is None:  # pragma: no cover - every call site passes a whitelisted id
            raise ValueError(f"not a whitelisted cue id: {cue_id!r}")
        self._sequence += 1
        return VoiceCue(
            cue_id=cue_id,
            text=text,
            sequence=self._sequence,
            timestamp_ms=frame.timestamp_ms,
            simulated=frame.simulated,
        )

    def _stable(self) -> bool:
        signatures = {_signature(frame) for frame in self._frames}
        return len(signatures) == 1


def guidance_frame_from_result(
    *,
    timestamp_ms: int,
    rep_count: int,
    state: str,
    usable: bool,
    quality_flags: Iterable[str] = (),
    simulated: bool = False,
) -> GuidanceFrame:
    """Build a :class:`GuidanceFrame` from an engine result without extra imports."""
    return GuidanceFrame(
        timestamp_ms=timestamp_ms,
        rep_count=rep_count,
        state=state,
        usable=usable,
        quality_flags=tuple(quality_flags),
        simulated=simulated,
    )
