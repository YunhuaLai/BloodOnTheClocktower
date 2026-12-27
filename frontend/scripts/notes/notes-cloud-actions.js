// 「云同步」卡片的按钮、输入和表单提交。

import { leavingText } from "../account-leaving.js";
import {
  cancelAccountDeletion,
  changeEmail,
  claimUnownedGames,
  closeAccountDeletion,
  decideGuestImport,
  getCloudState,
  openAccountDeletion,
  requestAccountDeletion,
  requestEmailCode,
  resolveCloudConflict,
  restoreCloudGame,
  setCloudDraft,
  settleLeftoverGames,
  signOut,
  startGoogleLogin,
  syncNow,
  verifyEmailCode,
} from "./notes-cloud.js";

export function handleCloudAction(action, button) {
  if (action === "cloud-send-code") {
    void requestEmailCode();
    return true;
  }
  if (action === "cloud-verify-code") {
    void verifyEmailCode();
    return true;
  }
  if (action === "cloud-google") {
    void startGoogleLogin();
    return true;
  }
  if (action === "cloud-change-email") {
    changeEmail();
    return true;
  }
  if (action === "sync-profiles") {
    import("../rooms/host.js").then(m => m.syncProfiles()).catch(() => alert("加载失败，请刷新重试。"));
    return true;
  }
  if (action === "cloud-sync-now") {
    void syncNow();
    return true;
  }
  if (action === "cloud-sign-out") {
    const { leavingAt } = getCloudState();
    if (window.confirm(leavingAt ? `退出后将返回游客空间。${leavingText(leavingAt)}，那天之前还能登录回来撤销。到期后回到这里，再选这台设备上的对局留下还是删掉。`
      : "退出后将返回游客空间。下次登录这个账号时，可以继续查看该账号的对局。")) {
      void signOut();
    }
    return true;
  }
  if (action === "account-delete-open") {
    void openAccountDeletion();
    return true;
  }
  if (action === "account-delete-close") {
    closeAccountDeletion();
    return true;
  }
  if (action === "account-delete-confirm") {
    void requestAccountDeletion();
    return true;
  }
  if (action === "account-delete-cancel") {
    void cancelAccountDeletion();
    return true;
  }
  if (action === "leftover-keep") {
    void settleLeftoverGames(true);
    return true;
  }
  if (action === "leftover-drop") {
    if (window.confirm("这些对局云端已经没有了，从这台设备上删掉后无法恢复。确定删除吗？")) {
      void settleLeftoverGames(false);
    }
    return true;
  }
  if (action === "cloud-import-guest" || action === "cloud-skip-guest") {
    void decideGuestImport(action === "cloud-import-guest");
    return true;
  }
  if (action === "cloud-claim-unowned") {
    void claimUnownedGames();
    return true;
  }
  if (action === "cloud-resolve-conflict") {
    const { gameId, cloudChoice } = button.dataset;
    if (gameId && ["local", "cloud", "both"].includes(cloudChoice)) {
      void resolveCloudConflict(gameId, cloudChoice);
    }
    return true;
  }
  if (action === "cloud-restore-game") {
    const { gameId } = button.dataset;
    if (gameId) void restoreCloudGame(gameId);
    return true;
  }
  return false;
}

// Typing in the card: kept in its state, so redrawing the card never loses it.
export function handleCloudFieldChange(target) {
  const field = target?.closest?.("[data-cloud-field]");
  if (!field) {
    return false;
  }
  setCloudDraft(field.dataset.cloudField, target.type === "checkbox" ? target.checked : target.value);
  return true;
}

// Enter in a field, or the form's main button.
export function handleCloudFormSubmit(form) {
  const kind = form?.dataset?.cloudForm;
  form?.querySelectorAll?.("[data-cloud-field]").forEach((input) => {
    setCloudDraft(input.dataset.cloudField, input.value);
  });
  if (kind === "send") {
    void requestEmailCode();
  } else if (kind === "verify") {
    void verifyEmailCode();
  }
}
