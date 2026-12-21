import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAP_HTML } from "../src/map.ts";

// The view runs in a browser; take its `show` function and stub what it calls.
const source = MAP_HTML.slice(
  MAP_HTML.indexOf("function show("),
  MAP_HTML.indexOf("const app = new App"),
);

const messageFor = (elements: unknown[], remark?: string): string => {
  let said = "";
  const say = (text: string) => {
    said = text;
  };
  const show = new Function("say", `${source}; return show;`)(say);
  show({
    content: [{ type: "text", text: JSON.stringify({ elements, remark }) }],
  });
  return said;
};

describe("map view", () => {
  it("shows the numbers of a count result", () => {
    const tags = { total: "3", nodes: "2", ways: "1", relations: "0" };
    assert.equal(
      messageFor([{ type: "count", tags }]),
      "Count: 3 (nodes: 2, ways: 1, relations: 0)",
    );
  });

  it("reports an aborted query instead of blaming the output mode", () => {
    const remark = "runtime error: Query timed out";
    assert.equal(messageFor([], remark), `The query did not finish: ${remark}`);
  });

  it("asks for geometry for other results it cannot draw", () => {
    assert.match(messageFor([{ type: "node", tags: {} }]), /cannot be drawn/);
  });
});
