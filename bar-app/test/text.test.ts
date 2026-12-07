// Text measured in pixels: fit, firstFit and wrap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { firstFit, fit, widthOf, wrap } from "../src/lib/text.ts";

test("widthOf measures each font with its own widths", () => {
  assert.equal(widthOf("12 blocked"), 35);
  assert.equal(widthOf("12 blocked", "bold"), 60);
  assert.equal(widthOf(""), 0);
});

test("fit leaves short text alone and cuts long text with ~", () => {
  assert.equal(fit("Ready", 50), "Ready");
  const cut = fit("Compare three vector databases", 40);
  assert.ok(cut.endsWith("~"));
  assert.ok(widthOf(cut) <= 40);
  assert.ok(widthOf("12 blocked", "bold") > 54 && widthOf(fit("12 blocked", 54, "bold"), "bold") <= 54);
});

test("firstFit takes the first choice that fits, else cuts the last", () => {
  assert.equal(firstFit(["12 blocked", "12 block.", "12"], 54, "bold"), "12 block.");
  assert.equal(firstFit(["1 blocked", "1 block.", "1"], 54, "bold"), "1 blocked");
  assert.equal(firstFit(["123 blocked", "123 block.", "123"], 54, "bold"), "123");
  assert.equal(firstFit(["a long line", "still too long"], 20), fit("still too long", 20));
});

test("wrap breaks on words and cuts the last line", () => {
  assert.deepEqual(wrap("one two three", 200, 2), ["one two three"]);
  const lines = wrap("The plugin is up but can't reach Workboard. Run: openclaw plugins enable workboard", 100, 2);
  assert.equal(lines.length, 2);
  assert.ok(lines[1]!.endsWith("~"));
  for (const l of lines) assert.ok(widthOf(l) <= 100);
  // A single word wider than the line is cut, not dropped.
  assert.deepEqual(wrap("Supercalifragilistic", 30, 3).length, 1);
});
