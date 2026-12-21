const UNCONFIRMED = "提交结果未确认，请刷新查看小队状态";

/**
 * 提交失败时给用户看的提示。业务限制（人数、频率等）由数据库以 { error } 正常返回，不走这里；
 * 这里处理请求本身出错：服务器明确拒绝（4xx）说明没有提交成功，只有断网、超时、5xx 才是「结果未确认」。
 */
export function submitErrorText(error) {
  if (error?.signedOut) return error.message || "登录已过期，请重新登录。";
  const status = Number(error?.status) || 0;
  if (status === 429) return "操作太频繁，请稍后再试";
  if (status < 400 || status >= 500) return UNCONFIRMED;
  // 数据库主动抛出的中文提示原样显示，英文的技术信息不给用户看。
  return /[\u4e00-\u9fff]/.test(error.message || "") ? error.message : "提交未成功，请检查填写的内容后重试";
}
