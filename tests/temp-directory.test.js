// 收尾删临时目录：Windows 一时占着文件时重试；真的删不掉时，报出来的话要和断言失败分得开。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

function busyDirectory(t, failures) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-temp-directory-"));
  fs.writeFileSync(path.join(directory, "file.js"), "");
  const remove = fs.rmSync;
  let left = failures;
  t.after(() => {
    fs.rmSync = remove;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  fs.rmSync = (target, options) => {
    if (target === directory && left > 0) {
      left -= 1;
      throw Object.assign(new Error(`ENOTEMPTY: directory not empty, rmdir '${target}'`), { code: "ENOTEMPTY" });
    }
    remove(target, options);
  };
  return directory;
}

test("a directory that Windows still holds for a moment is removed on another try", async (t) => {
  const directory = busyDirectory(t, 2);
  await removeTempDirectory(directory);
  assert.equal(fs.existsSync(directory), false);
});

test("a directory that cannot be removed is reported as a failed cleanup, with the original error", async (t) => {
  const directory = busyDirectory(t, Infinity);
  await assert.rejects(removeTempDirectory(directory), (error) => {
    assert.match(error.message, /^测试收尾失败，不是断言失败/);
    assert.ok(error.message.includes(directory));
    assert.equal(error.cause.code, "ENOTEMPTY");
    return true;
  });
});
