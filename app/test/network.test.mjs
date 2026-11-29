import test from "node:test";
import assert from "node:assert/strict";
import { fetchEndpoints } from "../lib/network.mjs";

test("protocol endpoint reads run concurrently and preserve configured order", async () => {
  const paths = [
    ["intent", "/intent"],
    ["pool", "/pool"],
    ["mine", "/mine"],
    ["resolver", "/resolver"],
    ["family", "/family"],
    ["child", "/child"]
  ];
  let active = 0;
  let maxActive = 0;
  const results = await fetchEndpoints(paths, async (key, path) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 20));
    active -= 1;
    return { key, path };
  });
  assert.equal(maxActive, paths.length);
  assert.deepEqual(results, paths.map(([key, path]) => ({ key, path })));
});
