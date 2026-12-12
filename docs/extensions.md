# Desktop command contributions

A normal Pi extension can opt into the desktop's native Extensions menu,
sidebar or composer.
Register a Pi command, then emit the following event in `session_start`:

```ts
pi.events.emit("pi-desktop:menu", {
  label: "Action label",
  command: "command-name",
});
```

Omit `location` (or use `"menu"`) for the native Extensions menu. Use
`location: "sidebar"` for a button below the thread list, or
`location: "composer"` for an item in the compact Extensions selector next
to the model picker. Each command may contribute once; the first valid
registration wins. Empty extension sections are hidden.

The command is the name of an existing extension command, without a leading
slash or arguments. The label is plain text (1–120 characters). Command names
use letters, digits, underscores, dots, colons or hyphens, beginning with a
letter or digit. Invalid contributions and duplicate command names are ignored.

Only the selected live Pi session's contributions appear on any surface. A saved session that
has not yet been opened by the adapter has no contributions. Commands are
disabled during an agent run. Activating a contribution invokes the native command in that
session, not a model prompt. The event is harmless in the Pi CLI.

Install extensions through Pi as usual and restart pi-desktop to load changes.
Project-local extensions remain subject to Pi project trust. No desktop-specific
loader or additional permissions are provided. The official build ships no
user extensions.
