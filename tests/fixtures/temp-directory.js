// 测试收尾时删掉自己的临时目录。
const fs = require("node:fs");
const { setTimeout: delay } = require("node:timers/promises"); // 先取好：有的测试会换掉 global.setTimeout

const ATTEMPTS = 5;
const WAIT_MS = 200;

// 系统忙时，Windows 可能还占着刚读过的文件（ENOTEMPTY / EPERM / EBUSY），要重试。不用 rmSync 的 maxRetries：Node 20 在
// Windows 上会为每个非空目录都等一遍，一次清理要几十秒；子目录被占着（EBUSY）时又一次都不重试。
// 收尾里抛的错会记在当前测试名下，看起来像断言失败，所以最后还是删不掉时要写明白是哪一种。
async function removeTempDirectory(directory) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      fs.rmSync(directory, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === ATTEMPTS) {
        throw new Error(`测试收尾失败，不是断言失败：试了 ${ATTEMPTS} 次都删不掉临时目录 ${directory}（${error.code}）`, { cause: error });
      }
      await delay(WAIT_MS * attempt); // 一次比一次久，一共 2 秒
    }
  }
}

module.exports = { removeTempDirectory };
