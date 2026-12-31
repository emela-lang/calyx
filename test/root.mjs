// A document of another library, with no more than what `Calyx.Root` asks for.
class Node {
  constructor(document, tag, data) {
    Object.assign(this, { ownerDocument: document, tag, data, nodeType: tag === null ? 3 : 1, parentNode: null, all: [], on: {} });
  }
  get firstChild() { return this.all[0] ?? null; }
  get lastChild() { return this.all.at(-1) ?? null; }
  get nextSibling() { return this.parentNode?.all[this.parentNode.all.indexOf(this) + 1] ?? null; }
  get previousSibling() { return this.parentNode?.all[this.parentNode.all.indexOf(this) - 1] ?? null; }
  set textContent(_) { for (const n of [...this.all]) n.remove(); }
  insertBefore(node, next) {
    // As the DOM does, which takes no node of another document.
    if (node.ownerDocument !== this.ownerDocument) throw new Error("a node of another document");
    node.remove();
    this.all.splice(next === null ? this.all.length : this.all.indexOf(next), 0, node);
    node.parentNode = this;
  }
  remove() {
    this.parentNode?.all.splice(this.parentNode.all.indexOf(this), 1);
    this.parentNode = null;
  }
  setAttribute() {}
  removeAttribute() {}
  addEventListener(name, f) { this.on[name] = f; }
}

export function root() {
  const document = {
    createElement: (tag) => new Node(document, tag, ""),
    createElementNS: (_, tag) => new Node(document, tag, ""),
    createTextNode: (data) => new Node(document, null, data),
  };
  return document.createElement("root");
}

const text = (node) => (node.tag === null ? node.data : `${node.tag}(${node.all.map(text).join("")})`);
export const show = (node) => node.all.map(text).join("");

const find = (node) => (node.on.click ? node : node.all.map(find).find(Boolean));
export const click = (node) => find(node).on.click({ type: "click", currentTarget: find(node) });
