# TidyTable

Paste a messy table, get clean data out. Everything runs in your browser: no server, no upload, no account.

Built for the Quackathon 24-hour hackathon (30 December 2026).

![TidyTable](docs/screenshot.png)

## What it does

You paste something that looks like a table - CSV, TSV, semicolon-separated, a Markdown table, or a block copied out of Excel or Google Sheets - and TidyTable:

1. **Reads it.** Detects the delimiter, finds the header, strips a BOM, handles quoted fields, and repairs rows that an unquoted thousands separator or a date comma had split into extra cells (`₹1,200.50`, `Dec 31, 2026`).
2. **Cleans it.** A visible, editable list of steps runs top to bottom: trim, drop empty rows, drop empty columns, remove duplicate rows, infer types and coerce values, normalize dates to ISO, change case, rename, split a column, drop a column.
3. **Hands it back.** Clean CSV, JSON, Markdown, or a runnable SQL `CREATE TABLE` plus `INSERT`s, with column types inferred from the data.

The cleaning recipe lives in the URL (`#r=...`). Copy the link and the same run reproduces on a different paste - that is the whole point of a recipe: a route you can replay instead of remembering the steps.

## Try it

Open `index.html` over any static server:

```sh
python3 -m http.server 8000
# then open http://127.0.0.1:8000
```

Click **Load messy sample** to see a deliberately broken paste: mixed date formats (`29/12/2026`, `2026-12-30`, `30 Dec 2026`, `Dec 31, 2026`), currency amounts with unquoted thousands separators, ragged whitespace, a duplicate row, and a blank row.

## Tests

```sh
node --test test/*.test.js
```

22 tests cover the parser (quoting, delimiters, Markdown tables, BOM, ragged rows, row repair), the type and date inference, every cleaning step, all four exporters, and the recipe round-trip through the URL token.

## Files

| Path | What it is |
| --- | --- |
| `src/core.js` | Parsing, typing, steps, exporters, recipe encoding. Pure functions, no DOM, no dependencies. |
| `src/app.js` | The UI: state, rendering, URL sync. |
| `index.html`, `styles.css` | The page. |
| `test/core.test.js` | The test suite. |
| `scripts/smoke.mjs`, `scripts/demo.mjs` | Playwright checks and the demo recording. |

## Notes on the numbers

- Type inference is per column: a column is `integer`, `number`, `date`, `boolean` or `string`. Currency symbols, thousands separators and a trailing `%` are stripped before a column is called numeric.
- Dates are ambiguous by nature. `29/12/2026` is read day-first; `12/29/2026` is read month-first, because the values themselves prove it. When every value is ambiguous the tool defaults to day-first and the step can be reordered or removed.
- Duplicate detection compares the trimmed, lowercased row, so `VIP` and `vip` count as the same row.

## How it was built

This was built in one night by a coding agent working from a written spec, on a Linux box, with the test suite as the loop: write a failing test, fix the parser, run the suite again. The two repairs that matter most (the over-wide row merge and the intended-width fix that stopped a broken row from adding phantom columns) came straight out of a failing test.

The Quackathon asks for Claude Code or Codex plus the Produck plugin. We could not use either: Claude Code and Codex are paid, and Produck's link flow needs the browser and the Produck daemon on the same machine, which a remote browser cannot do. The harness we did run is OpenCode with a free model. The Produck plugin installs and its local service runs, but nothing can be uploaded without linking a computer, so there is no Produck build trace for this entry. The write-up says so plainly rather than implying one.

## Licence

MIT.
