// 「云同步」卡片的按钮、输入和表单提交。

import { changeEmail, requestEmailCode, setCloudDraft, signOut, syncNow, verifyEmailCode } from "./notes-cloud.js";

export function handleCloudAction(action) {
  if (action === "cloud-send-code") {
    void requestEmailCode();
    return true;
  }
  if (action === "cloud-verify-code") {
    void verifyEmailCode();
    return true;
  }
  if (action === "cloud-change-email") {
    changeEmail();
    return true;
  }
  if (action === "cloud-sync-now") {
    void syncNow();
    return true;
  }
  if (action === "cloud-sign-out") {
    if (window.confirm("退出云同步登录？本机的对局会保留，之后不再自动同步。")) {
      void signOut();
    }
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
  setCloudDraft(field.dataset.cloudField, target.value);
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
