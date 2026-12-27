// 编辑资料：主页上的弹层，地址是 /profile#edit，返回键关掉它。取消、关闭和保存完以后关掉由 routes/profile.js 管。
import { icon } from "../icons.js";
import { getNotesSpaceId } from "../notes-state.js";
import { getCloudState } from "../notes/notes-cloud.js";
import { renderNotesSheet, syncNotesSheet } from "../notes/notes-sheet.js";
import { escapeHtml as html } from "../utils.js";
import { getDisplayName, readProfile, writeProfile } from "./identity.js";
import { leaveNotice } from "./layout.js";
import { onSocialChange, requestSocial } from "./social.js";

const CLOSE = 'type="button" data-notes-action="profile-edit-close"';

function renderEdit(signedIn) {
  const { name, bio } = readProfile();
  const shown = getDisplayName();
  // 第一次来就是为了填昵称：光标直接放进去。以后先念标题，手机上也不会一打开就弹出键盘。
  const head = `<div class="me-edit-head">
      <h2 tabindex="-1" ${name ? "data-sheet-autofocus" : ""}>编辑资料</h2>
      <button ${CLOSE} class="me-icon-button" data-sheet-close aria-label="关闭">${icon("close")}</button>
    </div>`;
  const body = `<form class="me-edit-form">
      <div class="me-edit-fields">
        <span class="me-avatar" aria-hidden="true"></span>
        <label class="me-field"><span>昵称</span><input name="nickname" maxlength="20" required value="${html(shown)}" autocomplete="nickname" ${name ? "" : "data-sheet-autofocus"}></label>
        <label class="me-field"><span>个人签名</span><input name="bio" maxlength="80" value="${html(bio)}" placeholder="写一句你的开场白" autocomplete="off"></label>
        <p>${signedIn ? "保存后昵称和签名将同步到账号，好友和申请双方可见。对局笔记不会分享。" : "资料仅保存在此浏览器，按账号和游客空间分别保存。"}</p>
        <p class="me-error" role="alert"></p>
      </div>
      <div class="me-edit-actions">
        <button ${CLOSE} class="me-button">取消</button>
        <button type="submit" class="me-button is-main">保存</button>
      </div>
    </form>`;
  return renderNotesSheet({ id: "profile-edit", label: "编辑资料", closeAction: "profile-edit-close", className: "me-sheet", head, body });
}

/** 主页已经画好了再调用。close：保存好以后回到来的地方。 */
export function mountEdit(app, close) {
  const space = getNotesSpaceId();
  const { signedIn } = getCloudState();
  const holder = document.createElement("div");
  holder.innerHTML = renderEdit(signedIn);
  app.append(holder);
  syncNotesSheet();
  const form = holder.querySelector("form");
  const { nickname, bio } = form.elements;
  const alert = form.querySelector('[role="alert"]');
  const showAvatar = () => { form.querySelector(".me-avatar").textContent = Array.from(nickname.value.trim() || getDisplayName(space))[0]; };
  let isEdited = false;
  form.oninput = () => {
    isEdited = true;
    showAvatar();
  };
  // 云端的昵称和签名读到了：还没动过就换成它，动过的不盖掉。
  const stopSocial = onSocialChange(() => {
    if (isEdited) return;
    const saved = readProfile(space);
    nickname.value = saved.name || nickname.value;
    bio.value = saved.bio;
    showAvatar();
  });
  showAvatar();
  form.onsubmit = async (event) => {
    event.preventDefault();
    const profile = { name: nickname.value.trim(), bio: bio.value.trim() };
    if (!profile.name) {
      alert.textContent = "请填写昵称";
      return;
    }
    if (!signedIn) {
      try {
        writeProfile(space, profile);
      } catch {
        alert.textContent = "无法保存，请检查浏览器存储空间或权限。";
        return;
      }
      close();
      return;
    }
    const controls = [...form.querySelectorAll("button, input")].filter((control) => !control.disabled);
    alert.textContent = "正在保存…";
    controls.forEach((control) => { control.disabled = true; });
    try {
      const { error } = await requestSocial("save", profile);
      if (!form.isConnected) return;
      if (error) {
        alert.textContent = error;
        return;
      }
      leaveNotice("资料已同步");
      close();
    } catch {
      alert.textContent = "保存失败，请检查网络和登录状态后重试。";
    } finally {
      controls.forEach((control) => { control.disabled = false; });
    }
  };
  return { close: stopSocial };
}
