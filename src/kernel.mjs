// The host side of Calyx: the page, which computation read which state, and which component is
// to be told about it. It works on `document`, or on a small document of its own where there is
// none (Node.js, `emela test`).
//
// A place is where nodes are put: an element, or a region, the nodes between two empty texts.
// Regions form a tree. Clearing one drops everything below it: nodes, readers and components.

const SVG = "http://www.w3.org/2000/svg";

// A small document.

class FakeNode {
  constructor(tag, data) {
    this.tag = tag; // null for a text
    this.data = data;
    this.attributes = new Map();
    this.listeners = new Map();
    this.childNodes = [];
    this.parentNode = null;
  }
  get nextSibling() {
    const all = this.parentNode?.childNodes ?? [];
    return all[all.indexOf(this) + 1] ?? null;
  }
  insertBefore(node, next) {
    node.remove();
    const at = next === null ? this.childNodes.length : this.childNodes.indexOf(next);
    this.childNodes.splice(at, 0, node);
    node.parentNode = this;
  }
  remove() {
    if (this.parentNode === null) return;
    this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1);
    this.parentNode = null;
  }
  setAttribute(name, value) {
    this.attributes.set(name, value);
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  addEventListener(name, f) {
    this.listeners.set(name, f);
  }
}

const doc = globalThis.document ?? {
  createElement: (tag) => new FakeNode(tag, ""),
  createElementNS: (_, tag) => new FakeNode(tag, ""),
  createTextNode: (data) => new FakeNode(null, data),
};

// Places.

class Place {
  constructor(node, start, end, owner, svg) {
    this.node = node;
    this.start = start; // null for an element
    this.end = end; // null for an element: nodes go last
    this.owner = owner; // the region it is in, or null
    this.svg = svg;
    if (owner === undefined || start !== null || owner === null) {
      this.regions = new Set();
      this.readers = new Set();
      this.mail = null;
      this.dead = false;
      this.closing = 0; // components below that were told to stop and have not ended
      this.text = null; // the text, when it holds nothing else
    }
  }
}

// The region that `place` belongs to: itself, or the one its element was drawn in.
const regionOf = (place) => (place.regions === undefined ? place.owner : place);

const put = (place, node) => place.node.insertBefore(node, place.end);

const rootPlace = (node) => new Place(node, null, null, null, false);

export function root() {
  return rootPlace(doc.getElementById?.("app") ?? doc.body ?? doc.createElement("div"));
}

export const detached = () => rootPlace(doc.createElement("div"));

export function element(place, tag) {
  const svg = tag === "svg" || (place.svg && tag !== "foreignObject");
  const node = svg ? doc.createElementNS(SVG, tag) : doc.createElement(tag);
  put(place, node);
  return new Place(node, null, null, regionOf(place), svg);
}

export function text(place, value) {
  put(place, doc.createTextNode(value));
}

export function region(place) {
  const owner = regionOf(place);
  const start = doc.createTextNode("");
  const end = doc.createTextNode("");
  put(place, start);
  put(place, end);
  const made = new Place(place.node, start, end, owner, place.svg);
  owner.regions.add(made);
  if (owner.dead) made.dead = true;
  return made;
}

function drop(region, top, ids) {
  for (const id of region.readers) {
    forget(id);
    ids.push(id);
  }
  region.readers.clear();
  for (const r of region.regions) {
    r.dead = true;
    drop(r, top, ids);
    if (r.mail !== null) stop(r.mail, top);
  }
  region.regions.clear();
}

// Takes everything out of a region, and gives the ids of the readers that are gone.
export function clear(region) {
  const ids = [];
  drop(region, region, ids);
  region.text = null;
  const stopAt = region.end;
  let node = region.start === null ? region.node.childNodes[0] ?? null : region.start.nextSibling;
  while (node !== stopAt && node !== null) {
    const next = node.nextSibling;
    node.remove();
    node = next;
  }
  return ids;
}

export function remove(region) {
  const ids = [];
  const owner = region.owner;
  region.dead = true;
  drop(region, region, ids);
  if (region.mail !== null) stop(region.mail, region);
  clear(region);
  region.start.remove();
  region.end.remove();
  owner.regions.delete(region);
}

// Makes a region hold one text, without a new node when it did before.
export function setText(region, value) {
  if (region.text === null) {
    const ids = clear(region);
    region.text = doc.createTextNode(value);
    put(region, region.text);
    return ids;
  }
  if (region.text.data !== value) region.text.data = value;
  return [];
}

// Puts the regions, all in `place`, in this order. Those in the longest run that is in order
// already stay where they are.
export function order(place, regions) {
  const now = new Map();
  let i = 0;
  for (const r of place.regions) now.set(r, i++);
  const was = regions.map((r) => now.get(r));
  if (was.every((n, k) => k === 0 || was[k - 1] < n)) return;
  const tails = [];
  const before = new Array(was.length);
  for (let k = 0; k < was.length; k++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (was[tails[mid]] < was[k]) lo = mid + 1;
      else hi = mid;
    }
    before[k] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = k;
  }
  const stay = new Set();
  for (let k = tails.at(-1) ?? -1; k >= 0; k = before[k]) stay.add(k);
  let next = place.end;
  for (let k = regions.length - 1; k >= 0; k--) {
    const r = regions[k];
    if (!stay.has(k)) {
      let node = r.start;
      while (node !== null) {
        const after = node === r.end ? null : node.nextSibling;
        place.node.insertBefore(node, next);
        node = after;
      }
    }
    next = r.start;
  }
  place.regions = new Set(regions);
}

// Attributes.

const PROPERTIES = new Set(["value", "checked"]);

export function setAttribute(place, name, value) {
  const node = place.node;
  if (PROPERTIES.has(name)) {
    // Only when it differs, so that the caret of a field being typed in stays.
    if (node[name] !== value) node[name] = value;
  } else if (value === "" && name !== "alt") node.removeAttribute(name);
  else node.setAttribute(name, value);
}

export function setFlag(place, name, on) {
  if (PROPERTIES.has(name)) {
    if (place.node[name] !== on) place.node[name] = on;
  } else if (on) place.node.setAttribute(name, "");
  else place.node.removeAttribute(name);
}

// What an event says, as a text.
function payload(name, event) {
  if (name.startsWith("key")) return event.key ?? "";
  const target = event.currentTarget;
  if (target?.type === "checkbox") return String(target.checked);
  return target?.value ?? "";
}

export function listen(mail, place, name, id) {
  place.node.addEventListener(name, (event) => {
    if (name === "submit") event.preventDefault?.();
    if (mail.dead) return;
    const said = { id, text: payload(name, event) };
    if (mail.wake !== null && busy !== mail) wake(mail, said);
    else mail.events.push(said);
  });
}

// Components. Each has a mailbox, which its task waits on.

const waiting = new Set(); // for a place to be ready

function isReady(place) {
  for (let r = place; r !== null; r = r.owner) if (r.closing > 0) return false;
  return true;
}

// Waits until the components that `place` held before have ended.
export function ready(place, signal) {
  if (place.dead || isReady(place)) return undefined;
  return new Promise((resolve) => {
    const w = { place, resolve };
    waiting.add(w);
    signal.addEventListener("abort", () => waiting.delete(w));
  });
}

function wakeReady() {
  for (const w of waiting) {
    if (w.place.dead || isReady(w.place)) {
      waiting.delete(w);
      w.resolve();
    }
  }
}

export function open(place, owns) {
  const mail = { place, dead: place.dead, closed: false, wake: null, stop: null, events: [], text: "", holders: [] };
  if (owns) place.mail = mail;
  return mail;
}

function stop(mail, top) {
  if (mail.closed) return;
  mail.holders.push(top);
  top.closing++;
  if (mail.dead) return;
  mail.dead = true;
  mail.stop?.();
  release(mail);
}

export function close(mail) {
  if (mail.closed) return;
  mail.dead = true;
  mail.closed = true;
  if (mail.place.mail === mail) {
    mail.place.mail = null;
    if (!mail.place.dead) clear(mail.place);
  }
  for (const top of mail.holders) top.closing--;
  release(mail);
  wakeReady();
}

export const alive = (mail) => !mail.dead;

// Waits until the component is taken off the page.
export function stopped(mail) {
  if (mail.dead) return undefined;
  return new Promise((resolve) => (mail.stop = resolve));
}

function wake(mail, said) {
  const resolve = mail.wake;
  mail.wake = null;
  mail.text = said.text;
  resolve(said.id);
}

// Waits for an event or for something to draw again, and gives its id.
export function next(mail, signal) {
  release(mail);
  if (mail.events.length > 0) {
    const said = mail.events.shift();
    mail.text = said.text;
    return said.id;
  }
  signal.addEventListener("abort", () => {
    mail.wake = null;
    release(mail);
  }, { once: true });
  return new Promise((resolve) => {
    mail.wake = resolve;
    pump();
  });
}

export const said = (mail) => mail.text;

// States and their readers.

const readers = new Map(); // id -> { mail, cells }
const dirty = new Set();
let ids = 0;
let reading = null; // the reader that is running
let busy = null; // the component that is drawing something again
let pumping = false;

export function reader(mail, place) {
  const id = ids++;
  readers.set(id, { id, mail, cells: new Set(), outer: null });
  regionOf(place).readers.add(id);
  return id;
}

export const listener = () => ids++;

function forget(id) {
  const r = readers.get(id);
  if (r === undefined) return;
  for (const cell of r.cells) cell.delete(id);
  readers.delete(id);
  dirty.delete(id);
}

export function begin(id) {
  const r = readers.get(id);
  for (const cell of r.cells) cell.delete(id);
  r.cells.clear();
  dirty.delete(id);
  r.outer = reading;
  reading = r;
}

// Whether anything was read.
export function end(id) {
  const r = readers.get(id);
  reading = r.outer;
  r.outer = null;
  return r.cells.size > 0;
}

export const cell = () => new Set();

export function read(cell) {
  if (reading === null) return;
  cell.add(reading.id);
  reading.cells.add(cell);
}

export function wrote(cell) {
  if (reading !== null) throw new Error("a state was written while the page is drawn; write it in the handler of an event");
  for (const id of cell) dirty.add(id);
  pump();
}

function release(mail) {
  if (busy !== mail) return;
  busy = null;
  pump();
}

function pump() {
  if (pumping || dirty.size === 0) return;
  pumping = true;
  queueMicrotask(() => {
    pumping = false;
    deliver();
  });
}

// Draws one thing at a time, the oldest first. What holds a component is older than what is in
// the component, so what is about to leave the page is not drawn with a state that it does not
// fit.
function deliver() {
  if (busy !== null || dirty.size === 0) return;
  const id = Math.min(...dirty);
  const { mail } = readers.get(id);
  if (mail.wake === null) return; // `next` comes back here
  dirty.delete(id);
  busy = mail;
  wake(mail, { id, text: "" });
}

// Tests.

// Waits until nothing is left to draw.
export async function settled() {
  let quiet = 0;
  while (quiet < 3) {
    await new Promise((r) => setTimeout(r, 0));
    quiet = dirty.size === 0 && busy === null && waiting.size === 0 ? quiet + 1 : 0;
  }
}

const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const VOID = new Set(["input", "br", "img", "hr"]);

function show(node) {
  if (node.tag === null) return escape(node.data);
  const attributes = [...node.attributes].map(([k, v]) => ` ${k}="${escape(v).replace(/"/g, "&quot;")}"`);
  if (node.value !== undefined) attributes.push(` value="${escape(node.value)}"`);
  if (node.checked === true) attributes.push(" checked");
  const open = `<${node.tag}${attributes.join("")}>`;
  return VOID.has(node.tag) ? open : `${open}${node.childNodes.map(show).join("")}</${node.tag}>`;
}

export const html = (place) => (place.node instanceof FakeNode ? place.node.childNodes.map(show).join("") : place.node.innerHTML);

const textOf = (node) => (node.tag === null ? node.data : node.childNodes.map(textOf).join(""));

function find(node, name, label) {
  for (const child of node.childNodes) {
    if (child.listeners?.has(name)) {
      if (textOf(child) === label || child.attributes.get("id") === label || child.attributes.get("placeholder") === label) return child;
    }
    const found = find(child, name, label);
    if (found !== null) return found;
  }
  return null;
}

// Fires `name` at the first element that listens to it and has the text, the id or the
// placeholder `label`. Whether there was one.
export function fire(place, name, label, value) {
  const node = find(place.node, name, label);
  if (node === null) return false;
  if (name === "input") node.value = value;
  node.listeners.get(name)({ currentTarget: node, key: value });
  return true;
}
