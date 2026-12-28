# Local documentation search

Search matches every whitespace-separated query term against each indexed title
and body. Matching uses NFC Unicode normalization followed by lowercasing. It does
not remove accents or equate different letters: `Bökesjön` and its decomposed
spelling match the same entries, while `Bokesjon` remains distinct. Result titles
retain their original spelling, language and deterministic index order.

The browser prepares matching text once after validating the index. Queries keep
the existing 100-character and ten-term limits. The producer still admits at most
10,000 entries and 26,214,400 UTF-8 bytes. This does not introduce fuzzy matching,
ranking, a remote search service or different publication inputs.

Results appear in batches of twenty. **Show more results** appends the next batch
and focuses its first link, including when the last batch hides the button.
Changing the query clears previous results and starts again at the first batch;
typing keeps focus in the search input. Counts describe all matches and the
number currently shown. Without JavaScript, the all-pages index remains available.

## Measured preparation tradeoff

An isolated native Mac ARM Chromium 160.0.8195.19 observation compared the accepted
search implementation at `5d7fdf780a634c54aa9b9c604f300e63f1b69b5f` with prepared
matching text. Both used public-CLI-generated search HTML and runtime. A local
server supplied controlled indexes with 1,000 entries: a 96,892-byte small control
and a 25,888,892-byte corpus near the admitted size limit. Each entry contained
`needle token`, repeated `fixed corpus ` padding and a unique `record-0000`-style
title. The larger corpus repeated the padding 1,985 times per entry; the control
used one repetition.

Each corpus had three fresh browser-process trials, ten warmup queries and 100
timed queries per trial. Queries cycled through `needle`, `needle token`,
`absentword`, `record-0999` and `NEEDLE`. Every observation checked the complete
match count and the first twenty titles against the same reference. Timing
covered synchronous input-handler execution, including filtering and DOM writes,
and excludes later paint. The table gives ranges across the three trials.

| Corpus and implementation | Handler p95 | Handler p99 | Renderer peak physical footprint |
| --- | --- | --- | --- |
| Small, accepted implementation | 0.3–0.4 ms | 0.4–2.9 ms | 32.0–32.5 MiB |
| Small, prepared text | 0.1–0.2 ms | 0.2 ms | 32.4–32.9 MiB |
| Near-limit, accepted implementation | 16.2–16.6 ms | 16.6–16.9 ms | 112.5–115.2 MiB |
| Near-limit, prepared text | 10.1 ms | 10.1–10.2 ms | 135.4–137.2 MiB |

Memory uses macOS `proc_pid_rusage` / `RUSAGE_INFO_V4`
`ri_lifetime_max_phys_footprint` for the observed Chromium renderer processes,
including page loading. It is neither JavaScript heap size nor simultaneous
whole-browser memory. Preparation trades additional retained memory for less
repeated corpus allocation and normalization. Observed near-limit page readiness
ranged from 129–199 ms before and 120–370 ms afterward; these small samples do not
establish a startup improvement. Browser scheduling and timer resolution affect
the results. They are local controlled observations, not deployed-site latency,
universal speedups or performance guarantees.

Functional browser controls separately build real 21- and 41-match consumers,
reach their last destinations by keyboard, narrow the query without duplicate or
stale links, and check both canonical Unicode spellings without changing display
text. Path validation, text-only result insertion and script-disabled fallback
remain covered independently of the performance corpus.
