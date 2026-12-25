// render.yaml and vercel.json: the settings that nothing else would miss when they go.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");

const read = (name) => fs.readFileSync(path.resolve(__dirname, "..", name), "utf8");

test("Render deploys main once CI passed, checks /api/health and stops the server itself, not npm", () => {
  const [service] = yaml.load(read("render.yaml")).services;
  assert.equal(service.runtime, "node");
  assert.equal(service.autoDeployTrigger, "checksPass");
  assert.equal(service.healthCheckPath, "/api/health");
  assert.equal(service.startCommand, "node backend/server.js", "npm in between may not pass SIGTERM on");
  assert.deepEqual(["env", "autoDeploy"].filter((name) => name in service), [], "deprecated");
  assert.match(read(".node-version"), /^\d+\s*$/, "a major version: patches come by themselves");
});

test("files that Vercel serves itself are sent with nosniff, like the server's own", () => {
  const { headers } = JSON.parse(read("vercel.json"));
  headers.forEach((rule) => {
    const value = rule.headers.find(({ key }) => key === "X-Content-Type-Options")?.value;
    assert.equal(value, "nosniff", rule.source);
  });
});
