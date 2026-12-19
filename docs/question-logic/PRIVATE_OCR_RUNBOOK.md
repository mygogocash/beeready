# Private Local OCR & Chapter-Index Runbook

> **Copyright rule (non-negotiable):** Commercial copyrighted books are used strictly to catalogue **question types and solving methods only**. NEVER commit raw scans, converted JPGs, OCR `.txt` / `-index.json` files, verbatim questions, choices, passages, or book images to git, PRs, issues, or docs.

## 1. Set Up `.git/info/exclude` (Mandatory)

Add `.book-scans/` to your **local** git exclude file (do not need to edit `.gitignore`):

```bash
echo '.book-scans/' >> .git/info/exclude
git check-ignore -v .book-scans/
```

The OCR CLI checks `git check-ignore -q` before reading or writing inside any git repo and exits with code `2` if a directory is not ignored or points into tracked areas (`docs/`, `content/`, `apps/`, `packages/`, `scripts/`).

## 2. Download Drive Photo Folders Privately

Download the reference photo folders into `.book-scans/raw/`.

> **Layout note:** The first Drive folder alone contains **~404 photos**. Do not assume a rigid 3-folder = 3-books split—inspect the photos first and use either subfolder-per-book or `--book-name` / `--split-ranges` as needed.

Keep original scans untouched; HEIC/HEIF conversion writes copies into `<out>/converted/<book>/`.

## 3. Run Local OCR

Preview the plan first with `--dry-run` (no conversions or writes):

```bash
# Flat folder (~404 photos) as a single book
bun run scripts/book-ocr.ts \
  --in .book-scans/raw/folder-1 \
  --book-name folder-1 \
  --dry-run

# Flat folder split into multiple books by 1-based natural-sorted photo range
bun run scripts/book-ocr.ts \
  --in .book-scans/raw/folder-1 \
  --split-ranges "vol1:1-150,vol2:151-404" \
  --dry-run

# Subfolder-per-book layout
bun run scripts/book-ocr.ts \
  --in .book-scans/raw \
  --out .book-scans/ocr
```

Remove `--dry-run` to execute.

**Free local engines (`--engine auto|vision|tesseract`):**
- **macOS (default `vision`):** converts `.heic`/`.heif` via `sips -s format jpeg`, then runs `scripts/book-ocr-vision.swift` (Apple Vision `VNRecognizeTextRequest`, `.accurate`, `["th-TH", "en-US"]`, language correction enabled). Automatically compiled to `<out>/.bin/book-ocr-vision` with `swiftc -O` for speed on large batches.
- **Linux / fallback (`tesseract`):** auto-selected when Vision is unavailable and `tesseract` is installed with `tha+eng` language data (`tesseract <imgPath> stdout -l tha+eng`).

Outputs written under `.book-scans/ocr/` (git-excluded):
- `<book>.txt` — UTF-8 text with exact page markers: `=== PAGE <n> (<original-filename>) ===`
- `<book>-index.json` — candidate Thai/English headings (`บทที่`, `ตอนที่`, `ส่วนที่`, `Chapter`, `Unit`, numbered headings) with page number & original filename

## 4. Spot-Check OCR Against Photos

1. Open `<book>-index.json` to jump to candidate chapter boundaries.
2. Search `<book>.txt` for `=== PAGE <n> (<original-filename>) ===` and visually spot-check key pages (tables, formulas, Thai numerals `๐-๙`, and Thai tone marks/vowels) against the original photo.
3. Expect occasional OCR noise on skewed/shadowed pages—trust the photo, not the raw text.

## 5. Extract Types & Methods Only

When drafting or updating question-logic catalogues:
- **DO:** capture abstract question archetypes, structural patterns, step-by-step solving methods, common distractor mechanisms, and topic taxonomy.
- **DO NOT:** copy sentences, question stems, answer choices, reading passages, diagrams, or page images from the OCR text.
- Write all new practice items from scratch.

## 6. Verify Laws & Official Rules

Never rely on a commercial book alone for legal facts, statutory numbers, deadlines, or amendments. Cross-check every legal/policy rule against primary official sources:
- **Royal Gazette (ราชกิจจานุเบกษา)**
- **Teachers' Council of Thailand — KSP (คุรุสภา)**
- **OBEC (สพฐ.)** (and OCSC / ก.พ. for civil-service rules)

## 7. Delete `.book-scans/` After Review

Once the catalogues are reviewed and approved, delete all local scans and OCR outputs:

```bash
rm -rf .book-scans/
git status
```

Verify `git status` is clean and no scan or OCR artifacts remain in your working tree (and empty Trash / temporary downloads if you copied files there).
