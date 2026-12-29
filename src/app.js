import {
  STEP_LIBRARY,
  defaultRecipe,
  parseTable,
  applyRecipe,
  inferColumnType,
  toCSV,
  toJSON,
  toMarkdown,
  toSQL,
  encodeRecipe,
  decodeRecipe,
} from "./core.js";

const SAMPLE = `  Order ID , Customer  ,Joined , Amount , Tags
1001,   Asha Rao , 29/12/2026 ,₹1,200.50, vip;repeat
1002,Ravi Kumar,2026-12-30,$980,vip
1003 , Meera Iyer ,30 Dec 2026 ,  ₹1,200.50 ,new
1003 , Meera Iyer ,30 Dec 2026 ,  ₹1,200.50 ,new
1004,Sunil Das,12/29/2026,700,new
,,,, 
1005,   Priya Nair ,Dec 31, 2026 ,1,050.00,repeat
`;

const els = {
  input: document.getElementById("input"),
  delimiter: document.getElementById("delimiter"),
  hasHeader: document.getElementById("hasHeader"),
  parseNote: document.getElementById("parse-note"),
  steps: document.getElementById("steps"),
  stepPicker: document.getElementById("step-picker"),
  stepArgs: document.getElementById("step-args"),
  stats: document.getElementById("stats"),
  preview: document.getElementById("preview"),
  empty: document.getElementById("empty"),
  exportOut: document.getElementById("export-out"),
  copyNote: document.getElementById("copy-note"),
  sample: document.getElementById("sample"),
  clear: document.getElementById("clear"),
  reset: document.getElementById("reset"),
  copyLink: document.getElementById("copy-link"),
  copyExport: document.getElementById("copy-export"),
  download: document.getElementById("download"),
  build: document.getElementById("build"),
};

const state = {
  raw: "",
  recipe: defaultRecipe(),
  format: "csv",
  options: { delimiter: "", hasHeader: true },
  result: null,
};

/* ------------------------------ recipe <-> URL ----------------------------- */

function readHash() {
  const match = /(?:^#|&)r=([^&]+)/.exec(window.location.hash);
  if (!match) return null;
  return decodeRecipe(match[1]);
}

function writeHash() {
  const token = encodeRecipe(state.recipe);
  const next = `#r=${token}`;
  if (window.location.hash !== next) {
    history.replaceState(null, "", next);
  }
}

/* -------------------------------- rendering ------------------------------- */

function compute() {
  if (!state.raw.trim()) {
    state.result = null;
    return;
  }
  const parsed = parseTable(state.raw, {
    delimiter: state.options.delimiter || undefined,
    hasHeader: state.options.hasHeader,
  });
  const { table, log } = applyRecipe(parsed, state.recipe);
  state.result = { parsed, table, log };
}

function typeOfColumn(table, index) {
  return inferColumnType(table.rows.map((row) => row[index]));
}

function renderPreview() {
  const head = els.preview.tHead;
  const body = els.preview.tBodies[0];
  head.innerHTML = "";
  body.innerHTML = "";

  if (!state.result || state.result.table.columns.length === 0) {
    els.empty.hidden = false;
    els.preview.hidden = true;
    els.stats.textContent = "";
    els.exportOut.textContent = "";
    return;
  }

  const { table } = state.result;
  els.empty.hidden = true;
  els.preview.hidden = false;

  const headRow = document.createElement("tr");
  table.columns.forEach((column, i) => {
    const th = document.createElement("th");
    th.textContent = column;
    const type = document.createElement("span");
    type.className = "type";
    type.textContent = typeOfColumn(table, i);
    th.append(type);
    headRow.append(th);
  });
  head.append(headRow);

  const maxRows = 200;
  table.rows.slice(0, maxRows).forEach((row) => {
    const tr = document.createElement("tr");
    row.forEach((cell) => {
      const td = document.createElement("td");
      if (typeof cell === "number") td.className = "num";
      if (typeof cell === "boolean") td.className = "bool";
      td.textContent = cell === "" || cell === null || cell === undefined ? "" : String(cell);
      tr.append(td);
    });
    body.append(tr);
  });

  const parsedRows = state.result.parsed.rows.length;
  const kept = table.rows.length;
  els.stats.textContent = `${kept} of ${parsedRows} rows`;
  els.stats.title = `${table.columns.length} columns, showing up to ${maxRows} rows`;
}

function stepDetail(step) {
  const bits = [];
  for (const key of ["column", "to", "separator", "mode"]) {
    if (step[key] !== undefined && step[key] !== "") bits.push(`${key}=${step[key]}`);
  }
  if (step.into) bits.push(`into=${step.into.join("+")}`);
  return bits.join("  ");
}

function renderSteps() {
  els.steps.innerHTML = "";
  state.recipe.forEach((step, index) => {
    const def = STEP_LIBRARY.find((entry) => entry.op === step.op);
    const li = document.createElement("li");

    const num = document.createElement("span");
    num.className = "num";
    num.textContent = String(index + 1);

    const label = document.createElement("span");
    label.className = "label";
    label.textContent = def?.label ?? step.op;
    const detail = stepDetail(step);
    if (detail) {
      const small = document.createElement("span");
      small.className = "detail";
      small.textContent = detail;
      label.append(small);
    }

    const moves = document.createElement("span");
    moves.className = "moves";
    const up = document.createElement("button");
    up.className = "icon ghost";
    up.textContent = "↑";
    up.title = "Move up";
    up.disabled = index === 0;
    up.onclick = () => move(index, -1);
    const down = document.createElement("button");
    down.className = "icon ghost";
    down.textContent = "↓";
    down.title = "Move down";
    down.disabled = index === state.recipe.length - 1;
    down.onclick = () => move(index, 1);
    const remove = document.createElement("button");
    remove.className = "icon ghost";
    remove.textContent = "✕";
    remove.title = "Remove step";
    remove.onclick = () => {
      state.recipe.splice(index, 1);
      update();
    };
    moves.append(up, down, remove);

    li.append(num, label, moves);
    els.steps.append(li);
  });
}

function renderArgs() {
  els.stepArgs.innerHTML = "";
  const columns = state.result?.table.columns ?? [];
  state.recipe.forEach((step, index) => {
    const def = STEP_LIBRARY.find((entry) => entry.op === step.op);
    if (!def || def.args.length === 0) return;

    const group = document.createElement("div");
    group.className = "arg-group";
    group.dataset.step = String(index);
    const heading = document.createElement("div");
    heading.className = "arg-head";
    heading.textContent = `Step ${index + 1} · ${def.label}`;
    group.append(heading);

    for (const arg of def.args) {
      const wrap = document.createElement("label");
      wrap.className = "arg";
      wrap.dataset.arg = arg;
      wrap.textContent = arg;

      let field;
      if (arg === "column") {
        field = document.createElement("select");
        const base = columns.length ? columns : ["column_1"];
        // Keep a column the step already points at, even if an earlier step
        // renamed or dropped it, so the step never looks blank.
        const options =
          step.column && !base.includes(step.column) ? [step.column, ...base] : base;
        options.forEach((column) => {
          const option = document.createElement("option");
          option.value = column;
          option.textContent = base.includes(column) ? column : `${column} (renamed)`;
          if ((step.column ?? options[0]) === column) option.selected = true;
          field.append(option);
        });
        field.value = step.column ?? options[0];
        if (!step.column) step.column = field.value;
      } else if (arg === "mode") {
        field = document.createElement("select");
        ["lower", "upper", "title"].forEach((mode) => {
          const option = document.createElement("option");
          option.value = mode;
          option.textContent = mode;
          if ((step.mode ?? "lower") === mode) option.selected = true;
          field.append(option);
        });
        field.value = step.mode ?? "lower";
        if (!step.mode) step.mode = field.value;
      } else {
        field = document.createElement("input");
        field.type = "text";
        field.value = step[arg] ?? "";
        field.placeholder = arg === "into" ? "first, last" : arg === "separator" ? " " : arg;
      }

      field.onchange = () => {
        if (arg === "column" && def.op === "split") {
          const previous = step.column;
          const wasDefault =
            Array.isArray(step.into) &&
            step.into[0] === `${previous}_1` &&
            step.into[1] === `${previous}_2`;
          step.column = field.value;
          if (wasDefault || !step.into) {
            step.into = [`${field.value}_1`, `${field.value}_2`];
          }
          update();
          return;
        }
        if (arg === "into") {
          step.into = field.value
            .split(",")
            .map((part) => part.trim())
            .filter(Boolean);
        } else {
          step[arg] = field.value;
        }
        update();
      };
      wrap.append(field);
      group.append(wrap);
    }
    els.stepArgs.append(group);
    if (def.op === "split" && !step.into) {
      step.into = [`${step.column}_1`, `${step.column}_2`];
    }
    void index;
  });
}

function renderExport() {
  if (!state.result) {
    els.exportOut.textContent = "";
    return;
  }
  const { table } = state.result;
  const text =
    state.format === "csv"
      ? toCSV(table)
      : state.format === "json"
        ? toJSON(table)
        : state.format === "markdown"
          ? toMarkdown(table)
          : toSQL(table, "tidy_table");
  els.exportOut.textContent = text;
}

function renderParseNote() {
  const warnings = state.result?.parsed.warnings ?? [];
  const delimiter = state.result?.parsed.delimiter;
  const parts = [];
  if (delimiter) parts.push(`Read as ${delimiter}-separated`);
  parts.push(...warnings);
  els.parseNote.textContent = parts.join(" · ");
}

function render() {
  renderSteps();
  renderArgs();
  renderPreview();
  renderExport();
  renderParseNote();
}

function update() {
  compute();
  writeHash();
  render();
}

function move(index, delta) {
  const next = index + delta;
  if (next < 0 || next >= state.recipe.length) return;
  const [step] = state.recipe.splice(index, 1);
  state.recipe.splice(next, 0, step);
  update();
}

/* ---------------------------------- wiring -------------------------------- */

function addStep(op) {
  const def = STEP_LIBRARY.find((entry) => entry.op === op);
  if (!def) return;
  const step = { op };
  const columns = state.result?.table.columns ?? [];
  if (def.args.includes("column")) step.column = columns[0] ?? "column_1";
  if (def.args.includes("mode")) step.mode = "lower";
  if (def.args.includes("separator")) step.separator = " ";
  if (def.args.includes("into")) step.into = [`${step.column}_1`, `${step.column}_2`];
  state.recipe.push(step);
  update();
}

function fillStepPicker() {
  STEP_LIBRARY.forEach((def) => {
    const option = document.createElement("option");
    option.value = def.op;
    option.textContent = def.label;
    els.stepPicker.append(option);
  });
}

els.input.addEventListener("input", () => {
  state.raw = els.input.value;
  update();
});

els.delimiter.addEventListener("change", () => {
  state.options.delimiter = els.delimiter.value;
  update();
});

els.hasHeader.addEventListener("change", () => {
  state.options.hasHeader = els.hasHeader.checked;
  update();
});

els.stepPicker.addEventListener("change", () => {
  const op = els.stepPicker.value;
  els.stepPicker.value = "";
  if (op) addStep(op);
});

els.sample.addEventListener("click", () => {
  els.input.value = SAMPLE;
  state.raw = SAMPLE;
  state.options.hasHeader = true;
  els.hasHeader.checked = true;
  state.recipe = defaultRecipe().concat([
    { op: "normalizeDates" },
    { op: "case", column: "Customer", mode: "title" },
  ]);
  update();
});

els.clear.addEventListener("click", () => {
  els.input.value = "";
  state.raw = "";
  update();
});

els.reset.addEventListener("click", () => {
  state.recipe = defaultRecipe();
  update();
});

els.copyLink.addEventListener("click", async () => {
  writeHash();
  try {
    await navigator.clipboard.writeText(window.location.href);
    els.copyNote.textContent = "Recipe link copied.";
    els.copyNote.classList.add("ok");
  } catch {
    els.copyNote.textContent = window.location.href;
  }
  setTimeout(() => {
    els.copyNote.textContent = "";
    els.copyNote.classList.remove("ok");
  }, 2500);
});

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((other) => other.classList.remove("is-active"));
    tab.classList.add("is-active");
    state.format = tab.dataset.format;
    renderExport();
  });
});

els.copyExport.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(els.exportOut.textContent);
    els.copyExport.textContent = "Copied";
  } catch {
    els.copyExport.textContent = "Copy failed";
  }
  setTimeout(() => (els.copyExport.textContent = "Copy"), 1600);
});

const EXT = { csv: "csv", json: "json", markdown: "md", sql: "sql" };
const MIME = {
  csv: "text/csv",
  json: "application/json",
  markdown: "text/markdown",
  sql: "text/plain",
};

els.download.addEventListener("click", () => {
  const blob = new Blob([els.exportOut.textContent], { type: MIME[state.format] });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `tidytable.${EXT[state.format]}`;
  link.click();
  URL.revokeObjectURL(url);
});

/* ---------------------------------- start --------------------------------- */

const fromHash = readHash();
if (fromHash && fromHash.length > 0) state.recipe = fromHash;
els.hasHeader.checked = state.options.hasHeader;
fillStepPicker();
els.build.textContent = "v0.1.0";
update();
