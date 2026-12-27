// 够测试用的假 DOM：解析页面模板写出来的 HTML，能按选择器找元素、改属性、派发会冒泡的点按。
// 选择器只支持标签、#id、.class、[属性]、[属性="值"]、:disabled、:checked、:not(…)、:is(…)，用空格连成后代，用逗号并列。
import assert from "node:assert/strict";

const VOID_TAGS = new Set(["br", "hr", "img", "input", "circle", "path"]);
const ENTITIES = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&#039;": "'", "&amp;": "&" };
const decode = (text) => text.replace(/&(?:lt|gt|quot|amp|#0?39);/g, (entity) => ENTITIES[entity]);
const attributeName = (key) => `data-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
const datasetKey = (name) => name.slice(5).replace(/-(.)/g, (_, letter) => letter.toUpperCase());
const SIMPLE = /^(?:([\w-]+)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="?([^"\]]*)"?)?\]|:(disabled|checked)|:not\(([^()]+)\)|:is\(([^()]+)\))/;
// 括号里的逗号和空格不断开：`.a :is(input, select)` 是一个选择器，两节。
const splitOutside = (text, separator) => text.split(new RegExp(`${separator}(?![^(]*\\))`)).map((part) => part.trim()).filter(Boolean);

export class MiniElement {
  constructor(tag, page) {
    Object.assign(this, { tag, page, parent: null, children: [], attributes: new Map(), listeners: {}, scrolled: 0 });
    this.style = { setProperty: (name, value) => { this.style[name] = String(value); } };
    this.dataset = new Proxy({}, {
      get: (_, key) => this.attributes.get(attributeName(key)),
      set: (_, key, value) => { this.attributes.set(attributeName(key), String(value)); return true; },
      ownKeys: () => [...this.attributes.keys()].filter((name) => name.startsWith("data-")).map(datasetKey),
      getOwnPropertyDescriptor: (_, key) => ({ value: this.attributes.get(attributeName(key)), enumerable: true, configurable: true }),
    });
    this.classList = {
      contains: (name) => this.className.split(/\s+/).includes(name),
      add: (...names) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(" "); },
      remove: (...names) => { this.className = this.className.split(/\s+/).filter((name) => !names.includes(name)).join(" "); },
      toggle: (name, on) => this.classList[on ? "add" : "remove"](name),
    };
  }

  get tagName() { return this.tag.toUpperCase(); }
  get name() { return this.getAttribute("name") || ""; }
  get isConnected() { return this.page.body.contains(this); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  hasAttribute(name) { return this.attributes.has(name); }

  get textContent() { return this.children.map((child) => (typeof child === "string" ? child : child.textContent)).join(""); }
  set textContent(text) { this.children = text === "" ? [] : [String(text)]; }
  set innerHTML(html) { this.children = []; parse(html, this); }
  set outerHTML(html) {
    const holder = new MiniElement("div", this.page);
    parse(html, holder);
    holder.children.forEach((child) => { child.parent = this.parent; });
    this.parent.children.splice(this.parent.children.indexOf(this), 1, ...holder.children);
  }

  get type() { return this.getAttribute("type") || ""; }
  set type(value) { this.setAttribute("type", value); }
  get defaultValue() { return this.tag === "textarea" ? this.textContent : this.getAttribute("value") ?? ""; }
  /** 最后一段。文字在 children 里只是字符串，这里包一层，改它的 textContent 就只换掉那一段。 */
  get lastChild() {
    const { children } = this;
    const last = children.length - 1;
    if (typeof children[last] !== "string") return children[last] ?? null;
    return { get textContent() { return children[last]; }, set textContent(text) { children[last] = String(text); } };
  }

  get value() {
    if (this.chosen !== undefined || this.tag !== "select") return this.chosen ?? this.defaultValue;
    const options = this.querySelectorAll("option");
    return (options.find((option) => option.hasAttribute("selected")) || options[0]).getAttribute("value");
  }
  set value(value) { this.chosen = String(value); }
  get elements() { return Object.fromEntries(this.querySelectorAll("[name]").map((field) => [field.getAttribute("name"), field])); }

  append(...nodes) {
    nodes.forEach((node) => {
      if (typeof node !== "string") node.parent = this;
      this.children.push(node);
    });
  }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); this.parent = null; }

  matches(selector) { return splitOutside(selector, ",").some((each) => matchesPath(this, splitOutside(each, "\\s+"))); }
  closest(selector) { return this.matches(selector) ? this : this.parent?.closest(selector) || null; }
  querySelectorAll(selector) {
    return this.children.filter((child) => typeof child !== "string")
      .flatMap((child) => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }

  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  removeEventListener(type, listener) { this.listeners[type] = (this.listeners[type] || []).filter((each) => each !== listener); }
  dispatch(type) {
    const event = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
    for (let element = this; element; element = element.parent) {
      element[`on${type}`]?.(event);
      (element.listeners[type] || []).forEach((listener) => listener(event));
    }
    return event;
  }
  /** 点一下。禁用、藏起来的按钮点不到，测试里点它就是写错了。 */
  click() {
    for (let element = this; element; element = element.parent) {
      assert.ok(!element.hidden && !element.disabled, `点不到：${this.tag} ${[...this.attributes].join(" ")}`);
    }
    const { defaultPrevented } = this.dispatch("click");
    const fold = this.closest("summary")?.parent; // 折叠是浏览器自己开关的
    if (fold && !defaultPrevented) fold.open = !fold.open;
  }
  showModal() { this.open = true; }
  close() { this.open = false; this.onclose?.({ type: "close", target: this }); }
  focus() { this.page.focused = this; }
  blur() { if (this.page.focused === this) this.page.focused = null; }
  select() {}
  setSelectionRange(start, end) { Object.assign(this, { selectionStart: start, selectionEnd: end }); }
  contains(other) { return other === this || Boolean(other?.parent && this.contains(other.parent)); }
  scrollIntoView() { this.scrolled += 1; }
}
for (const name of ["hidden", "disabled", "open", "checked"]) {
  Object.defineProperty(MiniElement.prototype, name, {
    get() { return this.hasAttribute(name); },
    set(on) { if (on) this.setAttribute(name, ""); else this.removeAttribute(name); },
  });
}
for (const [name, attribute] of [["className", "class"], ["id", "id"]]) {
  Object.defineProperty(MiniElement.prototype, name, {
    get() { return this.getAttribute(attribute) || ""; },
    set(value) { this.setAttribute(attribute, value); },
  });
}

function matchesPath(element, path) {
  if (!matchesOne(element, path[path.length - 1])) return false;
  if (path.length === 1) return true;
  for (let above = element.parent; above; above = above.parent) {
    if (matchesPath(above, path.slice(0, -1))) return true;
  }
  return false;
}

function matchesOne(element, compound) {
  let rest = compound;
  while (rest) {
    const found = SIMPLE.exec(rest);
    assert.ok(found, `假 DOM 不认识的选择器：${compound}`);
    const [all, tag, id, className, attribute, value, state, not, is] = found;
    if (tag && element.tag !== tag) return false;
    if (id && element.id !== id) return false;
    if (className && !element.classList.contains(className)) return false;
    if (attribute && (value === undefined ? !element.hasAttribute(attribute) : element.getAttribute(attribute) !== value)) return false;
    if (state && !element[state]) return false;
    if (not && element.matches(not)) return false;
    if (is && !element.matches(is)) return false;
    rest = rest.slice(all.length);
  }
  return true;
}

function parse(html, root) {
  const open = [root];
  const top = () => open[open.length - 1];
  for (const [, closing, tag, attributes, selfClosing, text] of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:\s+[\w:-]+(?:="[^"]*"|='[^']*')?)*)\s*(\/?)>|([^<]+)/g)) {
    if (text !== undefined) {
      if (text.trim()) top().append(decode(text));
    } else if (closing) {
      assert.equal(top().tag, tag, `标签没有配对：</${tag}>`);
      open.pop();
    } else {
      const element = new MiniElement(tag, root.page);
      for (const [, name, quoted, value = quoted || ""] of attributes.matchAll(/([\w:-]+)(?:="([^"]*)"|='([^']*)')?/g)) element.setAttribute(name, decode(value));
      top().append(element);
      if (!selfClosing && !VOID_TAGS.has(tag)) open.push(element);
    }
  }
  assert.equal(open.length, 1, `标签没有关上：<${top().tag}>`);
}

/** 一个空页面：{ document, body, app, focused, emit(type) }。app 就是 #app。 */
export function createPage() {
  const page = { focused: null, listeners: {} };
  page.body = new MiniElement("body", page);
  page.app = new MiniElement("main", page);
  page.app.id = "app";
  page.body.append(page.app);
  page.emit = (type) => (page.listeners[type] || []).forEach((listener) => listener({ type }));
  page.document = {
    hidden: false, body: page.body,
    get activeElement() { return page.focused || page.body; },
    createElement: (tag) => new MiniElement(tag, page),
    querySelector: (selector) => page.body.querySelector(selector),
    querySelectorAll: (selector) => page.body.querySelectorAll(selector),
    getElementById: (id) => page.body.querySelector(`#${id}`),
    addEventListener: (type, listener) => { (page.listeners[type] ||= []).push(listener); },
    removeEventListener: (type, listener) => { page.listeners[type] = (page.listeners[type] || []).filter((each) => each !== listener); },
  };
  return page;
}
