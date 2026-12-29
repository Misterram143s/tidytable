// TidyTable core: parsing, cleaning steps, recipe encode/decode, exporters.
// Pure functions only. No DOM, no network, no dependencies.

/* ------------------------------------------------------------------ */
/* Parsing                                                             */
/* ------------------------------------------------------------------ */

const DELIMITERS = [
  { char: "\t", name: "tab" },
  { char: ",", name: "comma" },
  { char: ";", name: "semicolon" },
  { char: "|", name: "pipe" },
];

/** Split one delimited line into cells, honouring double quotes. */
export function splitLine(line, delimiter) {
  const cells = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (ch === delimiter) {
      cells.push(cell);
      cell = "";
    } else {
      cell += ch;
    }
  }
  cells.push(cell);
  return cells;
}

/** Count delimiter occurrences outside quotes on a single line. */
function countOutsideQuotes(line, char) {
  let count = 0;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === char) count++;
  }
  return count;
}

export function detectDelimiter(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "").slice(0, 12);
  if (lines.length === 0) return { char: ",", name: "comma" };
  let best = DELIMITERS[0];
  let bestScore = -1;
  for (const candidate of DELIMITERS) {
    const counts = lines.map((l) => countOutsideQuotes(l, candidate.char));
    const positive = counts.filter((c) => c > 0);
    if (positive.length === 0) continue;
    const frequency = positive.length / counts.length;
    const mean = positive.reduce((a, b) => a + b, 0) / positive.length;
    const spread = Math.max(...positive) - Math.min(...positive);
    const score = frequency * 10 + mean - spread * 2;
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

function looksLikeMarkdownTable(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length < 2) return false;
  const rule = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;
  return lines[0].includes("|") && rule.test(lines[1]);
}

function stripMarkdownPipes(line) {
  let out = line.trim();
  if (out.startsWith("|")) out = out.slice(1);
  if (out.endsWith("|")) out = out.slice(0, -1);
  return out;
}

/**
 * Parse pasted text into { columns, rows, delimiter, hasHeader, warnings }.
 * rows are arrays of strings, all padded to columns.length.
 */
export function parseTable(text, options = {}) {
  const warnings = [];
  let source = text.replace(/^\uFEFF/, "");
  const markdown = looksLikeMarkdownTable(source);
  let delimiter = options.delimiter
    ? DELIMITERS.find((d) => d.char === options.delimiter) ?? DELIMITERS[1]
    : null;

  if (markdown) {
    delimiter = DELIMITERS[3];
    source = source
      .split(/\r?\n/)
      .filter((line) => !/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line))
      .join("\n");
  }
  if (!delimiter) delimiter = detectDelimiter(source);

  const rawLines = source.split(/\r?\n/).filter((line) => line.trim() !== "");
  const grid = rawLines.map((line) => {
    const cleaned = markdown ? stripMarkdownPipes(line) : line;
    return splitLine(cleaned, delimiter.char).map((cell) => cell.trim());
  });

  if (grid.length === 0) {
    return { columns: [], rows: [], delimiter: delimiter.name, hasHeader: false, warnings };
  }

  // The header, or the most common row length, is the intended width. A single
  // broken row must not add phantom columns.
  const width = intendedWidth(grid);
  let repaired = 0;
  for (const row of grid) {
    if (row.length > width) {
      // A row split wider than the header usually means an unquoted thousands
      // separator or a date with a comma in it. Put those cells back together.
      if (repairRow(row, width)) repaired++;
    }
    while (row.length < width) row.push("");
  }

  const headerGuess = options.hasHeader ?? guessHeader(grid);
  const columns = headerGuess
    ? dedupeNames(grid[0].map((name, i) => name || `column_${i + 1}`))
    : Array.from({ length: width }, (_, i) => `column_${i + 1}`);
  const rows = headerGuess ? grid.slice(1) : grid;

  const ragged = grid.filter((row) => row.length < width).length;
  if (ragged > 0) warnings.push("Some rows were shorter than the header; empty cells were filled in.");
  if (repaired > 0) warnings.push(`${repaired} row${repaired === 1 ? "" : "s"} were re-joined where an unquoted comma had split a value.`);
  if (!headerGuess) warnings.push("No header row was detected, so columns are numbered.");

  return { columns, rows, delimiter: delimiter.name, hasHeader: headerGuess, warnings };
}

function intendedWidth(grid) {
  const counts = new Map();
  for (const row of grid) counts.set(row.length, (counts.get(row.length) ?? 0) + 1);
  let width = grid[0].length;
  let best = 0;
  for (const [length, count] of counts) {
    if (count > best || (count === best && length === grid[0].length)) {
      width = length;
      best = count;
    }
  }
  return width;
}

const MERGE_RULES = [
  { left: /^[-+]?[^\d\s]*\d{1,3}$/, right: /^\d{3}(?:\.\d+)?$/, join: "," },
  { left: /^\d{1,3}$/, right: /^\d{3}(?:\.\d+)?$/, join: "," },
  { left: /^[A-Za-z]{3,9}\.?\s+\d{1,2}$/, right: /^\d{4}$/, join: ", " },
  { left: /^\d{1,2}\s*[A-Za-z]{3,9}$/, right: /^\d{4}$/, join: " " },
  { left: /^[A-Za-z]{3,9}\.?$/, right: /^\d{1,2}$/, join: " " },
];

/**
 * Merge cells of an over-wide row until it fits `width`, using patterns that
 * show the split happened inside one value. Returns true when it fits now.
 */
export function repairRow(row, width) {
  while (row.length > width) {
    let bestIndex = -1;
    let bestJoin = null;
    for (let i = 0; i < row.length - 1 && bestIndex === -1; i++) {
      const left = String(row[i] ?? "").trim();
      const right = String(row[i + 1] ?? "").trim();
      for (const rule of MERGE_RULES) {
        if (rule.left.test(left) && rule.right.test(right)) {
          bestIndex = i;
          bestJoin = rule.join;
          break;
        }
      }
    }
    if (bestIndex === -1) return false;
    const merged = String(row[bestIndex] ?? "").trim() + bestJoin + String(row[bestIndex + 1] ?? "").trim();
    row.splice(bestIndex, 2, merged);
  }
  return true;
}

function guessHeader(grid) {
  if (grid.length === 0) return false;
  const first = grid[0];
  const filled = first.filter((cell) => cell !== "");
  if (filled.length === 0) return false;
  // A header is labels: no numbers or dates, and no repeated names.
  const everyLabel = filled.every((cell) => !isNumeric(cell) && !isDate(cell) && !isBoolean(cell));
  const unique = new Set(filled.map((c) => c.toLowerCase())).size === filled.length;
  return everyLabel && unique;
}

function dedupeNames(names) {
  const seen = new Map();
  return names.map((name) => {
    const key = name.toLowerCase();
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    return count === 0 ? name : `${name}_${count + 1}`;
  });
}

/* ------------------------------------------------------------------ */
/* Value typing                                                        */
/* ------------------------------------------------------------------ */

const CURRENCY = /^[-+]?[\s]*(?:[$€£₹¥]|rs\.?|inr|usd|eur|gbp)?\s*/i;
const PERCENT = /%$/;

export function isNumeric(value) {
  if (value === null || value === undefined) return false;
  let v = String(value).trim();
  if (v === "") return false;
  v = v.replace(PERCENT, "");
  v = v.replace(CURRENCY, "");
  v = v.replace(/,/g, "");
  if (v === "" || v === "-" || v === "+") return false;
  return /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(v);
}

export function toNumber(value) {
  let v = String(value).trim().replace(PERCENT, "").replace(CURRENCY, "").replace(/,/g, "");
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

/** Parse a date-ish string into { y, m, d } or null. Ambiguity resolved by dayFirst. */
export function parseDate(value, dayFirst = true) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (raw === "") return null;

  let m;
  // 2026-12-29 or 2026/12/29 (optionally with time)
  if ((m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(raw))) {
    const y = +m[1], mo = +m[2], d = +m[3];
    if (validYmd(y, mo, d)) return withTime({ y, m: mo, d }, m);
    return null;
  }
  // 29/12/2026 or 12/29/2026
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(raw))) {
    let a = +m[1], b = +m[2], y = +m[3];
    if (y < 100) y += y < 70 ? 2000 : 1900;
    const dayFirstLooksRight = a > 12 && b <= 12;
    const monthFirstLooksRight = b > 12 && a <= 12;
    let d, mo;
    if (dayFirstLooksRight) { d = a; mo = b; }
    else if (monthFirstLooksRight) { d = b; mo = a; }
    else if (dayFirst) { d = a; mo = b; }
    else { mo = a; d = b; }
    return validYmd(y, mo, d) ? { y, m: mo, d } : null;
  }
  // 29 Dec 2026 / 29-Dec-26
  if ((m = /^(\d{1,2})[\s-]([A-Za-z]{3,9})[\s,-]+(\d{2,4})$/.exec(raw))) {
    const mo = MONTHS[m[2].toLowerCase().slice(0, 4)] ?? MONTHS[m[2].toLowerCase().slice(0, 3)];
    let y = +m[3];
    if (y < 100) y += y < 70 ? 2000 : 1900;
    return mo && validYmd(y, mo, +m[1]) ? { y, m: mo, d: +m[1] } : null;
  }
  // Dec 29, 2026 / December 29 2026
  if ((m = /^([A-Za-z]{3,9})[\s-]+(\d{1,2})(?:st|nd|rd|th)?[\s,-]+(\d{2,4})$/.exec(raw))) {
    const mo = MONTHS[m[1].toLowerCase().slice(0, 4)] ?? MONTHS[m[1].toLowerCase().slice(0, 3)];
    let y = +m[3];
    if (y < 100) y += y < 70 ? 2000 : 1900;
    return mo && validYmd(y, mo, +m[2]) ? { y, m: mo, d: +m[2] } : null;
  }
  return null;
}

function withTime(date, match) {
  if (!match[4]) return date;
  return { ...date, h: +match[4], mi: +match[5], s: match[6] ? +match[6] : 0 };
}

function validYmd(y, m, d) {
  if (!(y >= 1000 && y <= 9999)) return false;
  if (!(m >= 1 && m <= 12)) return false;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d >= 1 && d <= days;
}

export function formatDate(date, withTime = false) {
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  const base = `${pad(date.y, 4)}-${pad(date.m)}-${pad(date.d)}`;
  if (!withTime || date.h === undefined) return base;
  return `${base}T${pad(date.h)}:${pad(date.mi)}:${pad(date.s ?? 0)}`;
}

export function isDate(value) {
  return parseDate(value, true) !== null || parseDate(value, false) !== null;
}

export function isBoolean(value) {
  const v = String(value ?? "").trim().toLowerCase();
  return ["true", "false", "yes", "no", "y", "n"].includes(v);
}

const TRUE_WORDS = new Set(["true", "yes", "y"]);
const FALSE_WORDS = new Set(["false", "no", "n"]);

export function toBoolean(value) {
  const v = String(value).trim().toLowerCase();
  if (TRUE_WORDS.has(v)) return true;
  if (FALSE_WORDS.has(v)) return false;
  return null;
}

/** Infer one column's type from its values. */
export function inferColumnType(values) {
  const filled = values.filter((v) => String(v ?? "").trim() !== "");
  if (filled.length === 0) return "empty";
  if (filled.every(isBoolean)) return "boolean";
  if (filled.every(isNumeric)) {
    return filled.every((v) => Number.isInteger(toNumber(v))) ? "integer" : "number";
  }
  const asDayFirst = filled.filter((v) => parseDate(v, true)).length;
  const asMonthFirst = filled.filter((v) => parseDate(v, false)).length;
  if (asDayFirst === filled.length || asMonthFirst === filled.length) return "date";
  if (asDayFirst / filled.length > 0.9 || asMonthFirst / filled.length > 0.9) return "date";
  return "string";
}

/* ------------------------------------------------------------------ */
/* Steps                                                               */
/* ------------------------------------------------------------------ */

export const STEP_LIBRARY = [
  { op: "trim", label: "Trim whitespace", args: [] },
  { op: "dropEmptyRows", label: "Drop empty rows", args: [] },
  { op: "dropEmptyColumns", label: "Drop empty columns", args: [] },
  { op: "dedupe", label: "Remove duplicate rows", args: [] },
  { op: "inferTypes", label: "Infer types and coerce values", args: [] },
  { op: "normalizeDates", label: "Normalize dates to ISO", args: [] },
  { op: "case", label: "Change text case", args: ["column", "mode"] },
  { op: "rename", label: "Rename column", args: ["column", "to"] },
  { op: "split", label: "Split column", args: ["column", "separator", "into"] },
  { op: "dropColumn", label: "Drop column", args: ["column"] },
];

/** Default recipe: the safe cleanup most messy pastes need. */
export function defaultRecipe() {
  return [
    { op: "trim" },
    { op: "dropEmptyRows" },
    { op: "dropEmptyColumns" },
    { op: "dedupe" },
    { op: "inferTypes" },
  ];
}

export function applyRecipe(table, recipe) {
  let state = {
    columns: [...table.columns],
    rows: table.rows.map((row) => [...row]),
    types: table.columns.map(() => "string"),
  };
  const log = [];
  for (const step of recipe) {
    const before = state.rows.length;
    state = applyStep(state, step);
    log.push({ op: step.op, rowsBefore: before, rowsAfter: state.rows.length });
  }
  state.types = state.columns.map((_, i) =>
    inferColumnType(state.rows.map((row) => row[i]))
  );
  return { table: state, log };
}

function applyStep(state, step) {
  const { columns, rows } = state;
  const index = (name) => columns.findIndex((c) => c === name);

  switch (step.op) {
    case "trim":
      return {
        ...state,
        rows: rows.map((row) => row.map((cell) => String(cell ?? "").trim())),
      };

    case "dropEmptyRows":
      return {
        ...state,
        rows: rows.filter((row) => row.some((cell) => String(cell ?? "").trim() !== "")),
      };

    case "dropEmptyColumns": {
      const keep = columns.map((_, i) =>
        rows.some((row) => String(row[i] ?? "").trim() !== "")
      );
      if (keep.every(Boolean)) return state;
      return {
        columns: columns.filter((_, i) => keep[i]),
        rows: rows.map((row) => row.filter((_, i) => keep[i])),
      };
    }

    case "dedupe": {
      const seen = new Set();
      const out = [];
      for (const row of rows) {
        const key = row.map((c) => String(c ?? "").trim().toLowerCase()).join("\u0001");
        if (!seen.has(key)) {
          seen.add(key);
          out.push(row);
        }
      }
      return { ...state, rows: out };
    }

    case "inferTypes":
      return {
        ...state,
        rows: rows.map((row) =>
          row.map((cell, i) => {
            const type = inferColumnType(rows.map((r) => r[i]));
            return coerce(cell, type);
          })
        ),
      };

    case "normalizeDates": {
      const dayFirst = step.dayFirst ?? guessDayFirst(state);
      return {
        ...state,
        rows: rows.map((row) =>
          row.map((cell) => {
            const parsed = parseDate(cell, dayFirst);
            return parsed ? formatDate(parsed, parsed.h !== undefined) : cell;
          })
        ),
      };
    }

    case "case": {
      const i = index(step.column);
      if (i < 0) return state;
      return {
        ...state,
        rows: rows.map((row) => {
          const copy = [...row];
          copy[i] = changeCase(String(copy[i] ?? ""), step.mode ?? "lower");
          return copy;
        }),
      };
    }

    case "rename": {
      const i = index(step.column);
      if (i < 0) return state;
      const next = [...columns];
      next[i] = step.to || next[i];
      return { ...state, columns: dedupeNames(next) };
    }

    case "split": {
      const i = index(step.column);
      if (i < 0) return state;
      const separator = step.separator ?? " ";
      const into = step.into ?? [`${step.column}_1`, `${step.column}_2`];
      const nextColumns = [
        ...columns.slice(0, i),
        ...into,
        ...columns.slice(i + 1),
      ];
      return {
        columns: dedupeNames(nextColumns),
        rows: rows.map((row) => {
          const parts = String(row[i] ?? "").split(separator);
          const padded = into.map((_, k) => (parts[k] ?? "").trim());
          return [...row.slice(0, i), ...padded, ...row.slice(i + 1)];
        }),
      };
    }

    case "dropColumn": {
      const i = index(step.column);
      if (i < 0) return state;
      return {
        columns: columns.filter((_, k) => k !== i),
        rows: rows.map((row) => row.filter((_, k) => k !== i)),
      };
    }

    default:
      return state;
  }
}

function coerce(cell, type) {
  const text = String(cell ?? "").trim();
  if (text === "") return "";
  switch (type) {
    case "integer":
    case "number": {
      const n = toNumber(text);
      return Number.isFinite(n) ? n : text;
    }
    case "boolean": {
      const b = toBoolean(text);
      return b === null ? text : b;
    }
    case "date": {
      const d = parseDate(text, true) ?? parseDate(text, false);
      return d ? formatDate(d, d.h !== undefined) : text;
    }
    default:
      return text;
  }
}

function guessDayFirst(state) {
  let dayFirst = 0;
  let monthFirst = 0;
  for (const row of state.rows) {
    for (const cell of row) {
      const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(String(cell ?? "").trim());
      if (!m) continue;
      const a = +m[1];
      const b = +m[2];
      if (a > 12) dayFirst++;
      else if (b > 12) monthFirst++;
    }
  }
  return dayFirst >= monthFirst;
}

function changeCase(text, mode) {
  if (mode === "upper") return text.toUpperCase();
  if (mode === "title") {
    return text.replace(/\w\S*/g, (word) => word[0].toUpperCase() + word.slice(1).toLowerCase());
  }
  return text.toLowerCase();
}

/* ------------------------------------------------------------------ */
/* Exporters                                                           */
/* ------------------------------------------------------------------ */

export function toCSV(table) {
  const escape = (value) => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [table.columns.map(escape).join(",")];
  for (const row of table.rows) lines.push(row.map(escape).join(","));
  return lines.join("\n");
}

export function toJSON(table) {
  return JSON.stringify(
    table.rows.map((row) =>
      Object.fromEntries(table.columns.map((column, i) => [column, row[i] ?? null]))
    ),
    null,
    2
  );
}

export function toMarkdown(table) {
  const widths = table.columns.map((column, i) =>
    Math.max(
      String(column).length,
      ...table.rows.map((row) => String(row[i] ?? "").length)
    )
  );
  const line = (cells) =>
    `| ${cells.map((cell, i) => String(cell ?? "").padEnd(widths[i])).join(" | ")} |`;
  const parts = [
    line(table.columns),
    `| ${widths.map((w) => "-".repeat(w)).join(" | ")} |`,
    ...table.rows.map((row) => line(row)),
  ];
  return parts.join("\n");
}

export function toSQL(table, tableName = "tidy_table") {
  const type = (column, i) => {
    const inferred = inferColumnType(table.rows.map((row) => row[i]));
    return (
      {
        integer: "INTEGER",
        number: "DOUBLE PRECISION",
        boolean: "BOOLEAN",
        date: "DATE",
        empty: "TEXT",
        string: "TEXT",
      }[inferred] ?? "TEXT"
    );
  };
  const ddl = `CREATE TABLE ${tableName} (\n${table.columns
    .map((column, i) => `  ${snake(column)} ${type(column, i)}`)
    .join(",\n")}\n);`;
  const rows = table.rows
    .map((row) => {
      const values = row.map((cell) => {
        if (cell === null || cell === undefined || cell === "") return "NULL";
        if (typeof cell === "number") return String(cell);
        if (typeof cell === "boolean") return cell ? "TRUE" : "FALSE";
        return `'${String(cell).replace(/'/g, "''")}'`;
      });
      return `INSERT INTO ${tableName} (${table.columns.map(snake).join(", ")}) VALUES (${values.join(", ")});`;
    })
    .join("\n");
  return rows ? `${ddl}\n\n${rows}` : ddl;
}

function snake(name) {
  const cleaned = String(name)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || "column";
}

/* ------------------------------------------------------------------ */
/* Recipe encoding                                                     */
/* ------------------------------------------------------------------ */

export function encodeRecipe(recipe) {
  const json = JSON.stringify(recipe);
  return base64urlEncode(json);
}

export function decodeRecipe(token) {
  try {
    const json = base64urlDecode(token);
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((step) => step && typeof step.op === "string");
  } catch {
    return null;
  }
}

function base64urlEncode(text) {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(text, "utf8").toString("base64url");
  }
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64urlDecode(token) {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(token, "base64url").toString("utf8");
  }
  const padded = token.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded.padEnd(padded.length + ((4 - (padded.length % 4)) % 4), "="));
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** One-shot convenience: text + recipe -> { table, log, warnings }. */
export function tidy(text, recipe = defaultRecipe(), options = {}) {
  const parsed = parseTable(text, options);
  const { table, log } = applyRecipe(parsed, recipe);
  return { table, log, warnings: parsed.warnings, parsed };
}
