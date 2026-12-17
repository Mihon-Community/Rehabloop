# Licence review — Mendeley upper-limb stroke rehabilitation dataset (2026-12-17)

Verified before any download, per `AGENTS.md`'s dataset-verification rule.
Terms below were read from the dataset page itself, not a third-party
summary. This file follows the format of `license_review.md`.

| Field | Value |
|---|---|
| Dataset | An upper limb stroke rehabilitation exercise video dataset |
| Repository | Mendeley Data |
| DOI | `doi:10.17632/49h9dcwx5v.1` (Version 1, published 26 February 2026) |
| Page | https://data.mendeley.com/datasets/49h9dcwx5v/1 |
| Licence | **CC BY 4.0** (stated under "Licence" on the dataset page) |
| Licence URI | https://creativecommons.org/licenses/by/4.0/ |
| `license_class` | `commercial_ok` (attribution required; no copyleft, no NC restriction) |
| Authors | Binoy Nair, S Nandana, M Thenmozhi Dharshini, Vismaya Viswanathan (Amrita Vishwa Vidyapeetham) |
| Contents (page) | 491 videos of volunteers performing four distinct upper-limb strengthening exercises (one exercise cycle per video), manually categorised `complete`/`incomplete`; recorded on a mobile phone camera and a webcam; exercises per Bonnyaud et al., *Self-rehabilitation booklet for Hemiplegic patients* (Fondation Garches, 2015) |
| Verified | 2026-12-17, dataset page fetched directly; file listing via the public files API (`/api/datasets/49h9dcwx5v/files`, paginated by folder) |

## What CC BY 4.0 permits here

Share and adapt for any purpose, including commercial use, with
attribution (creator identification, licence link, indication of changes).
There is no non-commercial restriction and no share-alike obligation.
Attribution is recorded here and must be carried into any model
provenance that trains on this corpus.

## Restrictions this project imposes on itself (beyond the licence)

- **Exercise identity only.** Training targets are the identity of the
  performed exercise (which of the four dataset exercises a clip shows),
  used to assess coverage of RehabLoop's catalogue. The dataset's
  `complete`/`incomplete` labels are execution judgements by the dataset
  creators; they are **not** used as training targets — predicting them
  would be predicting an annotator's quality judgement, which this
  project has excluded since Phase 2.
- No real-patient data is involved from RehabLoop's side; the corpus is
  already-published third-party research data used within its licence.
- The dataset page carries no visible ethics/IRB statement. The licence
  is the depositors' own CC BY dedication; consent scope beyond that
  could not be verified from the page and is recorded here as unknown
  rather than assumed. If that matters for a future production claim,
  it must be resolved with the depositors first.
- Raw videos stay outside Git (`ml/data/raw/`, gitignored), like the
  MobiPhysio corpus. Derived keypoint sequences likewise.

## Structure found in the file listing (2026-12-17)

Filenames are `AA_BB_CC_DD.mp4`. From the retrieved listing (311 of 491
files across 6 folders; the API caps responses and two folders were not
enumerated): `BB` takes values 01–04 (consistent with the four exercises),
`AA` 01–06 (consistent with subjects), `DD` a rep index, `CC` 00/01
(meaning unconfirmed — label or camera; resolved anatomically during the
probe). Anatomical identification of each folder's movement is recorded
in `ml/experiments/TAXONOMY_MAPPING.md`'s follow-up probe before any
training use.
