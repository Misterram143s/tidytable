import test from "node:test";
import assert from "node:assert/strict";
import {
  parseTable,
  splitLine,
  detectDelimiter,
  isNumeric,
  parseDate,
  inferColumnType,
  applyRecipe,
  defaultRecipe,
  toCSV,
  toJSON,
  toMarkdown,
  toSQL,
  encodeRecipe,
  decodeRecipe,
  tidy,
} from "../src/core.js";

test("splitLine handles quoted commas and escaped quotes", () => {
  assert.deepEqual(splitLine('a,b,c', ","), ["a", "b", "c"]);
  assert.deepEqual(splitLine('"Doe, Jane",42,"He said ""hi"""', ","), [
    "Doe, Jane",
    "42",
    'He said "hi"',
  ]);
});

test("detectDelimiter picks tabs over commas", () => {
  assert.equal(detectDelimiter("a\tb\tc\n1\t2\t3").name, "tab");
  assert.equal(detectDelimiter("a,b,c\n1,2,3").name, "comma");
  assert.equal(detectDelimiter("a;b;c\n1;2;3").name, "semicolon");
});

test("parseTable reads a header and pads ragged rows", () => {
  const parsed = parseTable("name,age\nAsha,31\nRavi");
  assert.deepEqual(parsed.columns, ["name", "age"]);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[1][1], "");
});

test("parseTable reads a markdown table", () => {
  const parsed = parseTable("| name | age |\n| --- | --- |\n| Asha | 31 |");
  assert.deepEqual(parsed.columns, ["name", "age"]);
  assert.deepEqual(parsed.rows, [["Asha", "31"]]);
});

test("parseTable handles a headerless block", () => {
  const parsed = parseTable("1,2\n3,4");
  assert.deepEqual(parsed.columns, ["column_1", "column_2"]);
  assert.equal(parsed.rows.length, 2);
});

test("parseTable strips a BOM", () => {
  const parsed = parseTable("\uFEFFname,age\nAsha,31");
  assert.deepEqual(parsed.columns, ["name", "age"]);
});

test("isNumeric accepts currency, thousands separators and percent", () => {
  assert.ok(isNumeric("1,234.50"));
  assert.ok(isNumeric("₹1,234"));
  assert.ok(isNumeric("45%"));
  assert.ok(isNumeric("-12.5"));
  assert.ok(!isNumeric("12abc"));
  assert.ok(!isNumeric(""));
});

test("parseDate handles ISO, day-first, month-name and month-first", () => {
  assert.deepEqual(parseDate("2026-12-29"), { y: 2026, m: 12, d: 29 });
  assert.deepEqual(parseDate("29/12/2026"), { y: 2026, m: 12, d: 29 });
  assert.deepEqual(parseDate("12/29/2026"), { y: 2026, m: 12, d: 29 });
  assert.deepEqual(parseDate("29 Dec 2026"), { y: 2026, m: 12, d: 29 });
  assert.deepEqual(parseDate("December 29, 2026"), { y: 2026, m: 12, d: 29 });
  assert.equal(parseDate("31/02/2026"), null);
  assert.equal(parseDate("not a date"), null);
});

test("parseDate keeps time when present", () => {
  assert.deepEqual(parseDate("2026-12-29T18:04:00"), {
    y: 2026, m: 12, d: 29, h: 18, mi: 4, s: 0,
  });
});

test("inferColumnType separates integers, numbers, dates and text", () => {
  assert.equal(inferColumnType(["1", "2", "3"]), "integer");
  assert.equal(inferColumnType(["1", "2.5"]), "number");
  assert.equal(inferColumnType(["2026-12-29", "29/12/2026"]), "date");
  assert.equal(inferColumnType(["yes", "no", "yes"]), "boolean");
  assert.equal(inferColumnType(["Asha", "Ravi"]), "string");
  assert.equal(inferColumnType(["", "  "]), "empty");
});

test("applyRecipe trims, drops empties and coerces types", () => {
  const parsed = parseTable('name, amount ,date\n Asha ,"₹1,200" ,29/12/2026\n\n Asha ,"₹1,200" ,29/12/2026\n');
  const { table } = applyRecipe(parsed, defaultRecipe());
  assert.deepEqual(table.columns, ["name", "amount", "date"]);
  assert.equal(table.rows.length, 1, "duplicate row removed");
  assert.equal(table.rows[0][1], 1200);
  assert.equal(table.rows[0][2], "2026-12-29");
});

test("dropEmptyColumns removes a blank column", () => {
  const parsed = parseTable("a,,c\n1,,3");
  const { table } = applyRecipe(parsed, [{ op: "dropEmptyColumns" }]);
  assert.deepEqual(table.columns, ["a", "c"]);
});

test("split and case steps reshape a column", () => {
  const parsed = parseTable("full\ntony stark\nsteve rogers");
  const { table } = applyRecipe(parsed, [
    { op: "split", column: "full", separator: " ", into: ["first", "last"] },
    { op: "case", column: "first", mode: "title" },
  ]);
  assert.deepEqual(table.columns, ["first", "last"]);
  assert.deepEqual(table.rows[0], ["Tony", "stark"]);
});

test("rename keeps column names unique", () => {
  const parsed = parseTable("a,b\n1,2");
  const { table } = applyRecipe(parsed, [{ op: "rename", column: "a", to: "b" }]);
  assert.deepEqual(table.columns, ["b", "b_2"]);
});

test("exporters produce CSV, JSON, Markdown and SQL", () => {
  const parsed = parseTable("name,amount\nAsha,1200\nRavi,900");
  const { table } = applyRecipe(parsed, defaultRecipe());
  assert.equal(toCSV(table), "name,amount\nAsha,1200\nRavi,900");
  assert.deepEqual(JSON.parse(toJSON(table))[0], { name: "Asha", amount: 1200 });
  assert.match(toMarkdown(table), /^\| name \| amount \|/);
  const sql = toSQL(table, "people");
  assert.match(sql, /CREATE TABLE people/);
  assert.match(sql, /amount INTEGER/);
  assert.match(sql, /INSERT INTO people \(name, amount\) VALUES \('Asha', 1200\);/);
});

test("CSV export quotes commas and quotes", () => {
  const table = { columns: ["a"], rows: [['x,y'], ['he said "no"']] };
  assert.equal(toCSV(table), 'a\n"x,y"\n"he said ""no"""');
});

test("recipe round-trips through the URL token", () => {
  const recipe = defaultRecipe().concat([{ op: "case", column: "name", mode: "title" }]);
  const token = encodeRecipe(recipe);
  assert.deepEqual(decodeRecipe(token), recipe);
  assert.equal(decodeRecipe("not-base64!!"), null);
});

test("tidy runs end to end", () => {
  const { table, log } = tidy("name,joined\nAsha,29/12/2026\nRavi,01/01/2027");
  assert.deepEqual(table.columns, ["name", "joined"]);
  assert.equal(table.rows[0][1], "2026-12-29");
  assert.equal(log.length, defaultRecipe().length);
});

test("repairRow re-joins a value split by an unquoted thousands separator", async () => {
  const { repairRow } = await import("../src/core.js");
  const row = ["1001", "Asha", "29/12/2026", "₹1", "200.50", "vip"];
  assert.equal(repairRow(row, 5), true);
  assert.deepEqual(row, ["1001", "Asha", "29/12/2026", "₹1,200.50", "vip"]);
});

test("repairRow re-joins a date split by its comma", async () => {
  const { repairRow } = await import("../src/core.js");
  const row = ["1005", "Priya", "Dec 31", "2026", "1", "050.00", "repeat"];
  assert.equal(repairRow(row, 5), true);
  assert.deepEqual(row, ["1005", "Priya", "Dec 31, 2026", "1,050.00", "repeat"]);
});

test("parseTable repairs an over-wide row instead of adding phantom columns", () => {
  const parsed = parseTable(
    'Order,Customer,Amount\n1001,Asha,"₹1,200.50"\n1002,Ravi,₹980'
  );
  assert.deepEqual(parsed.columns, ["Order", "Customer", "Amount"]);
  assert.equal(parsed.rows[0][2], "₹1,200.50");
});

test("parseTable repairs unquoted amounts in the middle of a row", () => {
  const parsed = parseTable("Order,Customer,Amount,Tags\n1001,Asha,₹1,200.50,vip");
  assert.deepEqual(parsed.columns, ["Order", "Customer", "Amount", "Tags"]);
  assert.deepEqual(parsed.rows[0], ["1001", "Asha", "₹1,200.50", "vip"]);
});
