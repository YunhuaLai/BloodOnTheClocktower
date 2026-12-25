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
  t.after(async () => {
    fs.rmSync = remove;
    await removeTempDirectory(directory);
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
  t.mock.method(global, "setTimeout", () => assert.fail("测试可能换掉了 setTimeout，收尾不能靠它"));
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

test("tests remove whole directories only through removeTempDirectory, which tries again", () => {
  const retryThemselves = ["fixtures/temp-directory.js", "fixtures/guide-page.js"];
  const list = (folder) => fs.readdirSync(path.join(__dirname, folder), { withFileTypes: true }).flatMap((entry) => {
    const name = path.posix.join(folder, entry.name);
    return entry.isDirectory() ? list(name) : [name];
  });
  const direct = list("")
    .filter((name) => /\.m?js$/.test(name) && !retryThemselves.includes(name))
    .filter((name) => /\brm(Sync|dirSync)?\([^;]*\brecursive\b/.test(fs.readFileSync(path.join(__dirname, name), "utf8")));
  assert.deepEqual(direct, [], "改用 tests/fixtures/temp-directory.js 的 removeTempDirectory：Windows 忙时直接删会偶发 ENOTEMPTY");
});
