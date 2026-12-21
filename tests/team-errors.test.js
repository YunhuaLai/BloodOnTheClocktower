const test = require("node:test");
const assert = require("node:assert/strict");
const errors = import("../frontend/scripts/routes/team-errors.js");

test("only an unanswered or failed request is reported as unconfirmed", async () => {
  const { submitErrorText } = await errors;
  for (const error of [undefined, new TypeError("x"), { status: 0, code: "network", message: "连不上云端。" }, { status: 503 }]) {
    assert.match(submitErrorText(error), /提交结果未确认/);
  }
});

test("a refusal says why, in Chinese", async () => {
  const { submitErrorText } = await errors;
  assert.equal(submitErrorText({ status: 429, message: "Too many requests" }), "操作太频繁，请稍后再试");
  assert.equal(submitErrorText({ status: 400, message: "小队已满" }), "小队已满");
  assert.equal(submitErrorText({ status: 400, message: "invalid input syntax for type uuid" }), "提交未成功，请检查填写的内容后重试");
  assert.equal(submitErrorText({ status: 0, signedOut: true, message: "登录已过期，请重新登录。" }), "登录已过期，请重新登录。");
});
