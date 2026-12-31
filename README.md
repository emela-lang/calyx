# Calyx

A library for reactive pages in [Emela](https://github.com/emela-lang/emela). Experimental: it needs
emela 0.30.0, its experimental features `markup`, `scoped-with` and `default-arguments`, and the JS
target, and any version may change how it is used.

```emela
import Calyx
import Calyx.Html.{button}
import Calyx.{Node, ReactiveState, part, show, text}
import Std.State.{State}

fn counter[V: Immediate, H]() -> Node[V, H] {
  part(|| {
    scoped with count = ReactiveState(0)
    show(<button on_click={|| bump(count)}>#{count.get()}</button>)
  })
}

# Knows nothing of Calyx: a test gives it a `State(0)`.
fn bump(count: use State[Int]) {
  count.update(|n| n + 1)
}
```

- A component runs once. What reads a state, a text, an attribute or a child, is run again when the
  state is written, and nothing around it. There is no list of dependencies.
- `show` does not return while the component is on the page. So what is opened before it with
  `scoped with` lives as long as the component: a state, a connection, a group of tasks. Its
  `release` runs when the component leaves.
- The handler of an event can wait. It is stopped when its component leaves the page. That of a row
  of `each` belongs to the component around the list, so it goes on when the row is removed.
- What draws cannot wait: `clock.sleep` in a text is a compile error.

## In place of an effect hook

| | |
|---|---|
| Open and close with the component | `scoped with room = Connected(id)`, a `dyn handler` with a `release` |
| Work while it is on the page | `scoped with tasks = Tasks()` and `tasks.start(...)` |
| A value out of other values | A function, or `Calyx.memo` |
| React to an event | The function of the event |
| Open again for another value | `<keyed by={id.get()} view={\|id\| chat(id)} />` |

With `keyed`, what the old component opened is closed before the new one opens anything.

## What there is

| | |
|---|---|
| `ReactiveState(initial)` | A state that the page follows. It provides the `State` of `Std.State` |
| `part(\|\| { ... show(...) })` | A component |
| `Calyx.memo(\|\| ..., \|x\| ...)` | A computation. Its readers are drawn again only when the result is another |
| `<when on={...}>` | Its children, kept while `on` stays true |
| `<keyed by={...} view={...} />` | Drawn anew when `by` is another value |
| `<each items={...} key={...} render={\|x\| row(...)} />` | A row for each item, kept by its key. A row is not a component: what has a state is a `part` in it |
| `Calyx.mount(\|\| app())` | Shows it in the element with the id `app` |
| `Calyx.Html` | The elements |
| `Calyx.mount_on(root, \|\| app())` | Shows it in an element that another library made, such as that of a terminal |
| `Calyx.Testing.page(\|\| app(), \|page\| ...)` | Clicks and types in a test, without a browser |

`examples/todo` is an app with all of it.

## Use

```toml
# Pome.toml
[dependencies]
"github.com/emela-lang/calyx" = "v0.1.0"

# It reaches the page through JavaScript.
[external]
allow = ["github.com/emela-lang/calyx"]

[experimental]
markup = true
scoped-with = true
default-arguments = true
```

## Mind

- The page follows a `ReactiveState(0)`. It does not follow the ordinary `State(0)`.
- `{if open.get() { <a_part /> } else { <b_part /> }}` makes the child anew each time that `open` is
  written, also with the same value. `<when>` and `<keyed>` do not.
- Writing a state while the page is drawn is a defect.
- An `<input>` keeps what was typed also when its `on_input` does not write it.
- `class`, `disabled` and `placeholder` can be left out. That takes `default-arguments` in the
  `Pome.toml` of the app too: without it, every attribute has to be written.
- A defect in an event ends the page.

## Tests

```sh
emela test
(cd examples/todo && emela pome install && emela build)
PUPPETEER=<a package.json beside puppeteer-core> CHROME=<path> node test/browser/todo.mjs
```

Names and some ideas are from [antiwebui-emelx](https://github.com/bea4dev/antiwebui-emelx).
