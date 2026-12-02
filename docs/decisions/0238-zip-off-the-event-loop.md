# 0238 ZIPs unpack off the event loop

- Date: 2026-11-06
- Status: accepted. Decided by the development team under the owner's go 2026-11-06; to review.

## Context
The unfiled inbox opens a scanner's ZIP (up to 300 files, 400 MB unpacked) and the data import opens an .xlsx
(a ZIP, up to 64 MB unpacked), both inside a web request, with fflate's `unzipSync`. The web server, the worker
(RUN_WORKER) and every clinic share one Node event loop, so one big ZIP froze everyone: 0.8 s for 100 MB of
half-compressible pages, measured 2026-11-06. Both limits also trusted the sizes the ZIP declares; fflate keeps
inflating past a declared size and truncates, so a 200 KB ZIP declaring 1 byte for 200 MB of zeros passed the
limits and held the loop 0.8 s.

## Decision
- **server/src/lib/unzip.ts** reads the central directory itself (ZIP64 included; fflate's filter does not
  expose local-header offsets) and runs the caller's filter on every entry before anything is inflated, so the
  limits, their messages and the filtering rules stay where they were (inbox.ts, sheet.ts).
- Each kept entry is inflated by a node:zlib `InflateRaw` stream on libuv's thread pool into a buffer of exactly
  the declared size, **one entry at a time per ZIP**, so one upload uses at most one pool thread (the pool's 4
  threads bound the whole server). Stored entries are views on the upload, not copies.
- The directory is read one entry at a time with the filter run inline (skipped entries are never collected),
  with a turn of the event loop every 1,024 entries; a ZIP listing more than 65,535 entries (a plain ZIP's own
  ceiling), or more than its directory has room for, is refused before any entry is read, and at most 1,000
  entries are kept. Why: 2.5M folder entries in 120 MB held the loop 2.6 s and 350 MB of heap (review
  2026-11-06). A name listed twice is unpacked once (the last entry, as fflate returned it); an empty file opens
  no inflater; each kept entry ends with a turn of the loop. An encrypted entry is refused only when kept, so a
  skipped `.DS_Store` never refuses the ZIP. The ZIP64 records are read only when the plain record overflowed.
- An entry that would pass its declared size stops at once; one shorter than declared or with another CRC-32
  (zlib.crc32, about 3 GB/s, per 1 MB chunk) is refused. This is deliberately stricter than fflate, which
  truncated or padded silently and never checked a CRC: a ZIP that fflate opened with a wrong size or CRC is now
  refused rather than filed damaged. The inbox answers «فایل ZIP خوانده نشد یا آسیب دیده
  است؛ آن را دوباره بسازید.» on `file`; the import keeps «فایل اکسل خوانده نشد…».
- **Not fflate's asynchronous `unzip`**: it starts one worker thread per entry over 512 KB, all at once (50
  entries held the loop 3.1 s on 4 cores, worse than `unzipSync`), still inflates smaller entries on the main
  thread, and trusts declared sizes. **Not a worker thread of our own**: it worked (≤ 37 ms stalls) but needed an
  eval'd worker, a path lookup for fflate and a SharedArrayBuffer copy, was unbounded per upload, and did not fix
  the declared sizes.

## Measured (2026-11-06, 4 cores, worst event-loop stall: before → after)
100 × 1 MB random (like JPEG scans) 27 → 5 ms; 50 × 2 MB half-compressible 838 → 4 ms; 20 × 5 MB text 241 →
10 ms; 300 × 400 KB text 228 → 14 ms; 1-byte-declared 200 MB entry 804 → 3 ms (refused). After the review: 2.5M folder entries (120 MB) refused in
under 1 ms (fflate 658 ms); 65,534 folder entries 6 ms worst stall; 20k empty duplicates of one sheet 3 ms.

## Decided by the development team under the owner's go 2026-11-06; to review
- One entry at a time per ZIP (slower on an idle server than parallel inflation, kinder to everyone else).
- Encrypted entries and methods other than stored and deflate are refused, as before in effect.
- The caps of 65,535 entries listed and 1,000 kept.
