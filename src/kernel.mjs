// The host side of Calyx: the page, which computation read which state, and which component is
// to be told about it. It works on the document of the element that it is given: that of the page,
// one that another library made (`rootPlace`), or a small one of its own where there is none
// (`emela test`).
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
  get nodeType() {
    return this.tag === null ? 3 : 1;
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes.at(-1) ?? null;
  }
  get nextSibling() {
    const all = this.parentNode?.childNodes ?? [];
    return all[all.indexOf(this) + 1] ?? null;
  }
  get previousSibling() {
    const all = this.parentNode?.childNodes ?? [];
    return all[all.indexOf(this) - 1] ?? null;
  }
  set textContent(_) {
    for (const node of this.childNodes) node.parentNode = null;
    this.childNodes = [];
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

// Nodes are made by the document that the ones around them are of. That of `FakeNode` is `doc`.
const documentOf = (node) => node.ownerDocument ?? doc;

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
      this.count = 0; // for the position of the next row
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

export const rootPlace = (node) => new Place(node, null, null, null, false);

export function root() {
  return rootPlace(doc.getElementById?.("app") ?? doc.body ?? doc.createElement("div"));
}

export const detached = () => rootPlace(doc.createElement("div"));

export function element(place, tag) {
  const svg = tag === "svg" || (place.svg && tag !== "foreignObject");
  const d = documentOf(place.node);
  const node = svg ? d.createElementNS(SVG, tag) : d.createElement(tag);
  put(place, node);
  return new Place(node, null, null, regionOf(place), svg);
}

export function text(place, value) {
  put(place, documentOf(place.node).createTextNode(value));
}

export function region(place) {
  const owner = regionOf(place);
  const start = documentOf(place.node).createTextNode("");
  const end = documentOf(place.node).createTextNode("");
  put(place, start);
  put(place, end);
  const made = new Place(place.node, start, end, owner, place.svg);
  owner.regions.add(made);
  if (owner.dead) made.dead = true;
  return made;
}

function drop(region, top, ids) {
  if (region instanceof Row) {
    forget(region.id);
    if (region.regions === null) return;
  } else {
    for (const id of region.readers) {
      forget(id);
      ids.push(id);
    }
    region.readers.clear();
  }
  for (const r of region.regions) {
    r.dead = true;
    drop(r, top, ids);
    if (r instanceof Place && r.mail !== null) stop(r.mail, top);
  }
  region.regions.clear();
}

function empty(region) {
  const { node, start, end } = region;
  if (start === null || (node.firstChild === start && node.lastChild === end)) {
    // It is all of its element.
    node.textContent = "";
    if (start !== null) {
      node.insertBefore(start, null);
      node.insertBefore(end, null);
    }
    return;
  }
  for (let n = start.nextSibling; n !== end; ) {
    const next = n.nextSibling;
    n.remove();
    n = next;
  }
}

// Takes everything out of a region, and gives the ids of the readers that are gone.
export function clear(region) {
  const ids = [];
  drop(region, region, ids);
  region.text = null;
  empty(region);
  return ids;
}

export function removeRow(r) {
  r.dead = true;
  drop(r, r.owner, []);
  const { last } = r;
  for (let node = r.first; node !== null; ) {
    const next = node === last ? null : node.nextSibling;
    node.remove();
    node = next;
  }
  r.owner.regions.delete(r);
}

// Takes all the rows out of a list. The list stays.
export function clearRows(list) {
  for (const r of list.regions) {
    r.dead = true;
    drop(r, list, []);
  }
  list.regions.clear();
  list.count = 0;
  empty(list);
}

// Makes a region hold one text, without a new node when it did before.
export function setText(region, value) {
  if (region.text === null) {
    const ids = clear(region);
    region.text = documentOf(region.node).createTextNode(value);
    put(region, region.text);
    return ids;
  }
  if (region.text.data !== value) region.text.data = value;
  return [];
}

// Rows.
//
// A row of a list is not a component. It is drawn by a walk over its tree, and drawn again by the
// same walk, which compares what it says with `slots`, what it said before, and writes to the page
// only what differs. When the walk finds another tree than before, the row is made anew.
//
// A state that the row reads is noted with the place in `slots` where the walk was. When it is
// written, the walk passes over the elements that have no such place in them, so that a list whose
// rows all read one state, as the one that is chosen, does not make all its trees again. What a
// child reads is noted at the first slot of the child, and what an attribute reads at its own.
//
// The slots of an element: its node, its tag, where its attributes begin, where its END is, the
// slots of its children, those of its attributes, END.

const SUB = Symbol("sub");
const END = Symbol("end");
const FRAGMENT = Symbol("fragment");
const ON = Symbol("on");

class Row {
  constructor(mail, list) {
    this.id = ids++;
    this.mail = mail;
    this.owner = list; // the region of the list
    this.first = null;
    this.last = null;
    this.slots = [];
    this.at = 0; // the next slot of the walk
    this.drawn = false;
    this.same = true; // the walk found the tree of before
    this.actions = 0;
    this.cells = null; // what it read: a cell, its place, a cell, its place, ...
    this.stale = null; // the places whose cells were written since
    this.whole = 0; // the walk compares everything before this slot
    this.cell = null; // its item, for the components in it
    this.regions = null; // the components in it
    this.position = list.count++;
    this.index = -1; // its place among the lines, as `settle` counted them last
    this.dead = list.dead;
    this.closing = 0;
    this.outer = null;
    this.svg = list.svg;
  }
}

let row = null; // the row of the walk
let parents = []; // the elements around, the last one is where nodes go
let parent = null;
let before = null; // where nodes go in `parent`, for the root of a row
let opened = []; // where the slots of the elements around are, while a row is made

export function newRow(mail, list) {
  const made = new Row(mail, list);
  readers.set(made.id, made);
  list.regions.add(made);
  return made;
}

export const rowId = (r) => r.id;

export function beginRow(r) {
  forgetCells(r);
  r.stale = null;
  r.whole = Infinity;
  walkRow(r);
}

// Begins a walk for what was written since the last one.
export function resumeRow(r) {
  if (r.stale === null) return beginRow(r);
  r.whole = 0;
  walkRow(r);
}

function walkRow(r) {
  row = r;
  r.at = 0;
  r.actions = 0;
  r.same = true;
  if (!r.drawn) {
    parent = r.owner.node;
    before = r.owner.end;
    r.last = before === null ? parent.lastChild : before.previousSibling;
  }
  dirty.delete(r.id);
  r.outer = reading;
  reading = r;
}

function isStale(r, from, to) {
  for (const at of r.stale) if (at >= from && at < to) return true;
  return false;
}

// Whether the row is as its tree says. If not, it is to be made anew.
export function endRow(r) {
  endReader(r);
  r.stale = null;
  row = null;
  parents = [];
  opened = [];
  if (r.drawn) return r.same && r.at === r.slots.length;
  // Its nodes are those after what was the last one.
  const last = before === null ? parent.lastChild : before.previousSibling;
  const first = r.last === null ? parent.firstChild : r.last.nextSibling;
  if (first !== null && first === last && first.nodeType === 1) {
    r.first = first;
    r.last = first;
  } else {
    // What is in it can come and go, so its ends are marked.
    const start = documentOf(parent).createTextNode("");
    const end = documentOf(parent).createTextNode("");
    parent.insertBefore(start, r.last === null ? parent.firstChild : r.last.nextSibling);
    parent.insertBefore(end, before);
    r.first = start;
    r.last = end;
  }
  r.drawn = true;
  parent = null;
  before = null;
  return true;
}

function putInRow(node) {
  parent.insertBefore(node, parents.length === 0 ? before : null);
}

// What there is to do in the element: 0 for nothing, and it is not closed then, 1 for its
// attributes, 2 for its children, 3 for both.
export function rowOpen(tag) {
  const r = row;
  if (r.drawn) {
    if (!r.same) return 0;
    const { slots, at } = r;
    if (slots[at + 1] !== tag) {
      r.same = false;
      return 0;
    }
    const attributes = slots[at + 2];
    const end = slots[at + 3];
    let todo = 3;
    if (at >= r.whole) {
      if (isStale(r, at, at + 1)) r.whole = end;
      else todo = (isStale(r, attributes, end) ? 1 : 0) + (isStale(r, at + 4, attributes) ? 2 : 0);
    }
    if (todo === 0) {
      r.at = end + 1;
      return 0;
    }
    parents.push(parent);
    parent = slots[at];
    r.at = todo === 1 ? attributes : at + 4;
    return todo;
  }
  const svg = tag === "svg" || r.svg || parent.namespaceURI === SVG;
  const d = documentOf(parent);
  const node = svg ? d.createElementNS(SVG, tag) : d.createElement(tag);
  putInRow(node);
  parents.push(parent);
  parent = node;
  opened.push(r.slots.length);
  r.slots.push(node, tag, -1, -1);
  return 3;
}

// The children are done, and the attributes come next.
function beginAttributes(r) {
  const at = opened[opened.length - 1];
  if (r.slots[at + 2] < 0) r.slots[at + 2] = r.slots.length;
}

// `attributes` tells whether they were walked.
export function rowClose(attributes) {
  const r = row;
  if (r.drawn) {
    if (!r.same) return;
    if (!attributes) {
      // The walk is where they begin. What is between was not looked at.
      while (r.slots[r.at] !== END) r.at += 2;
    }
    if (r.slots[r.at] !== END) return void (r.same = false);
    r.at++;
  } else {
    beginAttributes(r);
    r.slots[opened.pop() + 3] = r.slots.length;
    r.slots.push(END);
  }
  parent = parents.pop();
}

// A child that is several. It has a slot too, so that what the child read is noted before those of
// its element.
export function rowFragment() {
  const r = row;
  if (r.drawn) {
    if (!r.same) return;
    if (r.slots[r.at] !== FRAGMENT) return void (r.same = false);
    if (r.at >= r.whole && isStale(r, r.at, r.at + 1)) r.whole = Infinity;
    r.at++;
  } else r.slots.push(FRAGMENT);
}

export function rowText(value) {
  const r = row;
  if (r.drawn) {
    if (!r.same) return;
    const node = r.slots[r.at];
    if (node?.nodeType !== 3) return void (r.same = false);
    if (r.slots[r.at + 1] !== value) {
      node.data = value;
      r.slots[r.at + 1] = value;
    }
    r.at += 2;
    return;
  }
  const node = documentOf(parent).createTextNode(value);
  putInRow(node);
  r.slots.push(node, value);
}

function rowSet(name, value, set) {
  const r = row;
  if (r.drawn) {
    if (!r.same) return;
    if (r.slots[r.at] !== name) return void (r.same = false);
    if (r.slots[r.at + 1] !== value) {
      set({ node: parent }, name, value);
      r.slots[r.at + 1] = value;
    }
    r.at += 2;
    return;
  }
  beginAttributes(r);
  if (value !== "" && value !== false) set({ node: parent }, name, value);
  r.slots.push(name, value);
}

export const rowAttribute = (name, value) => rowSet(name, value, setAttribute);
export const rowFlag = (name, on) => rowSet(name, on, setFlag);

// One function for every row: what an element does is noted on it.
function onRowEvent(event) {
  const on = event.currentTarget[ON];
  const name = event.type;
  if (name === "submit") event.preventDefault?.();
  if (on.row.dead) return;
  tell(on.row.mail, { id: on.row.id, action: on.actions[name], text: payload(name, event), row: on.row });
}

export function rowListen(name) {
  const r = row;
  const action = r.actions++;
  if (r.drawn) {
    if (!r.same) return;
    if (r.slots[r.at] !== ON || r.slots[r.at + 1] !== name) return void (r.same = false);
    r.at += 2;
    return;
  }
  beginAttributes(r);
  parent[ON] ??= { row: r, actions: {} };
  parent[ON].actions[name] = action;
  parent.addEventListener(name, onRowEvent);
  r.slots.push(ON, name);
}

// A component in a row, which gets a region.
export function rowPart() {
  const r = row;
  if (r.drawn) {
    if (!r.same) return;
    if (r.slots[r.at] !== SUB) r.same = false;
    r.at++;
    return;
  }
  r.slots.push(SUB);
  const start = documentOf(parent).createTextNode("");
  const end = documentOf(parent).createTextNode("");
  putInRow(start);
  putInRow(end);
  r.regions ??= new Set();
  r.regions.add(new Place(parent, start, end, r, parent.namespaceURI === SVG));
}

export const rowParts = (r) => (r.regions === null ? [] : [...r.regions]);

// The item of a row, as the components in it read it.
export function readRow(r) {
  if (reading !== null && reading !== r) read((r.cell ??= new Set()));
}

// The rows are told one by one, in their order, after `settle`.
let counted = 0;
export function settle() {
  counted = 0;
}

// The place among the lines of the row with this id. -1 if it is gone.
export const rowIndex = (id) => readers.get(id)?.index ?? -1;

export function wroteRow(r) {
  r.index = counted++;
  if (r.cell !== null && r.cell.size > 0) wrote(r.cell);
}

const firstOf = (r) => r.first ?? r.start;
const lastOf = (r) => r.last ?? r.end;

// Puts the rows, all of `list`, in this order. Those in the longest run that is in order already
// stay where they are.
export function order(list, rows) {
  const n = rows.length;
  let sorted = true;
  for (let k = 1; k < n && sorted; k++) sorted = rows[k - 1].position < rows[k].position;
  if (sorted) return;
  const tails = [];
  const prior = new Array(n);
  for (let k = 0; k < n; k++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rows[tails[mid]].position < rows[k].position) lo = mid + 1;
      else hi = mid;
    }
    prior[k] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = k;
  }
  const stay = new Set();
  for (let k = tails.at(-1); k >= 0; k = prior[k]) stay.add(k);
  let next = list.end;
  for (let k = n - 1; k >= 0; k--) {
    const r = rows[k];
    if (!stay.has(k)) {
      const last = lastOf(r);
      let node = firstOf(r);
      while (node !== null) {
        const after = node === last ? null : node.nextSibling;
        list.node.insertBefore(node, next);
        node = after;
      }
    }
    next = firstOf(r);
    r.position = k;
  }
  list.count = n;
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
  regionOf(place).readers.add(id); // so that `clear` tells that its action is gone
  place.node.addEventListener(name, (event) => {
    if (name === "submit") event.preventDefault?.();
    if (!mail.dead) tell(mail, { id, action: 0, text: payload(name, event), row: null });
  });
}

function tell(mail, said) {
  mail.events.push(said);
  if (mail.wake !== null) wakeWithEvent(mail);
}

// What happened to a row that is gone since is dropped. An action is known by its number in the
// tree of the row, so a row that is to be drawn again is drawn first: if its tree is another one
// then, it is made anew, and what happened to the old one is dropped too.
function wakeWithEvent(mail) {
  while (mail.events.length > 0) {
    const said = mail.events[0];
    if (said.row !== null && !said.row.dead && dirty.delete(said.row.id)) {
      wake(mail, { id: said.row.id, action: -1, text: "" });
      return;
    }
    mail.events.shift();
    if (said.row?.dead) continue;
    wake(mail, said);
    return;
  }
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
  const mail = { place, dead: place.dead, closed: false, wake: null, stop: null, events: [], text: "", action: -1, holders: [] };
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
  mail.action = said.action;
  resolve(said.id);
}

// Waits for an event or for something to draw again, and gives its id.
export function next(mail, signal) {
  release(mail);
  signal.addEventListener("abort", () => {
    mail.wake = null;
    release(mail);
  }, { once: true });
  return new Promise((resolve) => {
    mail.wake = resolve;
    wakeWithEvent(mail);
    pump();
  });
}

export const said = (mail) => mail.text;

// Which action of a row it was, or -1 when the row is to be drawn again.
export const action = (mail) => mail.action;

// States and their readers.

const readers = new Map(); // id -> { mail, cells }
const dirty = new Set();
let ids = 0;
let reading = null; // the reader that is running
let busy = null; // the component that is drawing something again
let pumping = false;

export function reader(mail, place) {
  const id = ids++;
  readers.set(id, { id, mail, cells: null, outer: null });
  regionOf(place).readers.add(id);
  return id;
}

export const listener = () => ids++;

function forget(id) {
  const r = readers.get(id);
  if (r === undefined) return;
  if (r instanceof Row) forgetCells(r);
  else if (r.cells !== null) for (const cell of r.cells) cell.delete(id);
  readers.delete(id);
  dirty.delete(id);
}

function forgetCells(r) {
  if (r.cells === null) return;
  for (let k = 0; k < r.cells.length; k += 2) r.cells[k].delete(r.id);
  r.cells = null;
}

function beginReader(r) {
  if (r.cells !== null && r.cells.size > 0) {
    for (const cell of r.cells) cell.delete(r.id);
    r.cells.clear();
  }
  dirty.delete(r.id);
  r.outer = reading;
  reading = r;
}

function endReader(r) {
  if (reading !== r) throw new Error("the page was drawn by something that waits");
  reading = r.outer;
  r.outer = null;
}

export const begin = (id) => beginReader(readers.get(id));

// Whether anything was read.
export function end(id) {
  const r = readers.get(id);
  endReader(r);
  return r.cells !== null && r.cells.size > 0;
}

export const cell = () => new Set();

export function read(cell) {
  if (reading === null) return;
  cell.add(reading.id);
  if (reading instanceof Row) readInRow(reading, cell);
  else (reading.cells ??= new Set()).add(cell);
}

function readInRow(r, cell) {
  const at = r.drawn ? r.at : r.slots.length;
  if (r.cells === null) r.cells = [cell, at];
  else {
    for (let k = 0; k < r.cells.length; k += 2) if (r.cells[k] === cell && r.cells[k + 1] === at) return;
    r.cells.push(cell, at);
  }
}

export function wrote(cell) {
  if (reading !== null) throw new Error("a state was written while the page is drawn; write it in the handler of an event");
  for (const id of cell) {
    const r = readers.get(id);
    if (r instanceof Row) {
      r.stale ??= [];
      for (let k = 0; k < r.cells.length; k += 2) if (r.cells[k] === cell) r.stale.push(r.cells[k + 1]);
    }
    mark(id);
  }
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
  if (busy !== null) return;
  const id = oldest();
  if (id < 0) return;
  const { mail } = readers.get(id);
  if (mail.wake === null) return; // `next` comes back here
  dirty.delete(id);
  busy = mail;
  wake(mail, { id, action: -1, text: "" });
}

// The next thing to draw again, if it is of the same component, so that a component with many does
// not wait for each. -1 if there is none.
export function more(mail) {
  const id = oldest();
  if (id < 0 || readers.get(id).mail !== mail) return -1;
  if (busy !== null && busy !== mail) return -1;
  dirty.delete(id);
  mail.action = -1;
  return id;
}

// `dirty` in the order of age, from `head`. Some are not in `dirty` any more. What is marked is
// mostly older than what comes after it, and then nothing is sorted.
let queue = [];
let head = 0;
let sorted = true;

function mark(id) {
  if (dirty.has(id)) return;
  dirty.add(id);
  if (queue.length > head && queue[queue.length - 1] > id) sorted = false;
  queue.push(id);
}

function oldest() {
  if (!sorted) {
    queue = queue.slice(head).sort((a, b) => a - b);
    head = 0;
    sorted = true;
  }
  for (; head < queue.length; head++) if (dirty.has(queue[head])) return queue[head];
  queue = [];
  head = 0;
  return -1;
}

// Tests.

// Waits until the page is drawn, for `ms` at most.
export function drawn(ms, signal) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const end = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", end, { once: true });
    settled().then(end);
  });
}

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
  node.listeners.get(name)({ type: name, currentTarget: node, key: value });
  return true;
}
