# TidyTable - Quackathon submission write-up

**Public repo:** https://github.com/Misterram143s/tidytable
**Live app:** https://misterram143s.github.io/tidytable/
**Demo video:** https://youtu.be/_1ZSryZiUZk (0:35, recorded from the app itself).

## What it does

TidyTable is a browser-only data cleaner. You paste something that looks like a table - CSV, TSV, semicolon data, a Markdown table, or a block copied out of Excel or Google Sheets - and it gives you back clean, typed data you can export as CSV, JSON, Markdown, or a runnable SQL table.

It does three things:

1. **Reads the mess.** It detects the delimiter, finds the header, strips a BOM, handles quoted fields, and repairs rows that an unquoted thousands separator or a date comma had split into extra cells. `₹1,200.50` and `Dec 31, 2026` come back as one value each instead of two phantom columns.
2. **Cleans with a visible recipe.** The cleanup is a list of steps you can see, add, remove, and reorder: trim, drop empty rows, drop empty columns, dedupe, infer types and coerce values, normalize dates to ISO, change case, rename, split a column, drop a column. Nothing is hidden behind a "clean" button.
3. **Hands it back.** CSV, JSON, Markdown, or SQL with `CREATE TABLE` and typed columns, plus the type of every column shown above the data.

The recipe is encoded in the URL. Copy the link and the same run replays on a different paste - that is the point of a recipe: a route you can replay instead of remembering the steps.

## Why this one

Every messy dataset starts the same way: someone pastes a spreadsheet into a chat, and the commas, currencies and dates arrive broken. The fix is usually a throwaway script. TidyTable makes the fix a visible, shareable recipe that runs in the tab, so nothing sensitive is uploaded to a server.

## How it was built

- **Harness:** OpenCode 1.19.6 on a Linux machine, driving a free model, with the test suite as the loop.
- **No dependencies in the app.** `src/core.js` is pure functions: parsing, typing, steps, exporters, recipe encoding. The UI is plain DOM.
- **22 tests** (`node --test test/*.test.js`) cover the parser (quoting, delimiters, Markdown tables, BOM, ragged rows, over-wide row repair), date and type inference, every cleaning step, all four exporters, and the recipe round-trip.
- The two repairs that mattered most came out of failing tests: the over-wide row merge that re-joins values split by an unquoted comma, and the intended-width rule that stopped one broken row from adding phantom columns to the whole table.

## How Produck was used - plainly

**It was not.** The official brief says to install Produck on Claude Code or Codex. We had neither: both are paid. Produck does ship an OpenCode plugin, and we installed it: the plugin, its local service and its MCP tools all ran, and `produck check`-style status reported healthy. But linking the computer to the account requires the browser and the Produck daemon on the same machine (`127.0.0.1:7457`); our browser runs remotely, so the link page reports "missing its computer details" and the account stays unlinked. Without a link there is no drawn theme, no uploaded build trace, and no reuse lift.

So this entry has product quality and a real public repo, and it does not claim a Produck build trace it does not have. That is a miss on two of the three judging criteria, and it is the honest outcome of a paid-toolchain hackathon run without the paid toolchain.

## What is next

- Named recipes shared as a short link, so a team can apply the same cleanup to every weekly export.
- A "diff" view showing exactly which cells a step changed.
- Import by file drop, with the same recipe applied across several files at once.
