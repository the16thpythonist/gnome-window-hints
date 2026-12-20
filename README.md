# Window Hints

A GNOME Shell extension for using windows without the mouse:

- **Window hints** – every window on the workspace gets a letter; type it to switch to that window.
- **Click grid** – a grid of two-letter cells over the focused window; type two letters to click there.
- **Focus another screen** – jump to the next or previous monitor.

The default shortcuts (<kbd>Super</kbd>+<kbd>Ctrl</kbd>+<kbd>Alt</kbd> + a key) are awkward on
purpose: they are meant to be sent by a key remapper such as keyd, see [Shortcuts](#shortcuts).
GNOME Shell 50, Wayland.

## Window hints

Press <kbd>Super</kbd>+<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Space</kbd> and every window on the current
workspace gets a letter. Type the letter and that window comes to the front.

![Hints on four windows](docs/hints.png)

- Each label sits in the middle of the **largest part of its window you can actually see**, so
  a window mostly covered by others is labelled on the bit that shows.
- A window hidden completely behind others still gets a label; a yellow outline shows where it is.
- Each label shows the app icon and window title, so two windows of the same app can be told apart.
  The window that has focus now has a white key.
- Letters come from the home row first (`a s d f j k l g h`, then `q w e r u i o p …`), handed
  out left to right. Only when there are more windows than letters do some get two; the labels
  that no longer match the first letter then fade out.
- <kbd>Esc</kbd>, a click on empty space or the shortcut again cancels.
  <kbd>Backspace</kbd> takes back the first of two letters. Clicking a label also works.
- Minimized windows, the dock and the desktop are left out.

## Click grid

<kbd>Super</kbd>+<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>.</kbd> puts a grid over the focused window. Every cell has two
letters: the first (yellow) picks the row, the second the column. After the second letter the grid
closes and the mouse clicks the middle of that cell, like a real click.

![Click grid over a window](docs/grid.png)

- Cells are about 64 × 40 px, at most 24 per row and column (the number of hint letters).
- After the first letter only that row is shown, with large column letters. <kbd>Backspace</kbd>
  goes back to all rows; <kbd>Esc</kbd>, the shortcut again or a mouse click closes the grid
  without clicking.
- The mouse stays where it clicked.

**Detected targets (optional).** When the
[screen-targets](https://github.com/the16thpythonist/screen-targets) detector service runs, the same
shortcut first puts letters on the buttons, links and text fields it finds in a screenshot of the
window (text fields get a white key). Typing a label clicks the middle of that target; <kbd>Space</kbd>
switches to the grid, <kbd>Esc</kbd> closes. No banner covers the window. Without the service, or if it takes longer than 4 seconds, the grid opens
directly. The window screenshot goes to `$XDG_RUNTIME_DIR/window-hints/` and only to the local
service socket (`$XDG_RUNTIME_DIR/screen-targets.sock`); turn it off with the `detect-targets` setting.
Setting up the service takes four commands; see screen-targets'
[quick start](https://github.com/the16thpythonist/screen-targets#quick-start-background-service-for-window-hints).

## Focus another screen

With more than one screen, <kbd>Super</kbd>+<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>↓</kbd> focuses the
next screen to the right and <kbd>Super</kbd>+<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>↑</kbd> the one to the
left, wrapping around. The window you used last on that screen comes to the front; screens without a
window on the current workspace are skipped.

## Shortcuts

| Action | Default | keyd line (CapsLock as layer `nav`) | Gives |
|---|---|---|---|
| Window hints | <kbd>Super</kbd>+<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Space</kbd> | `[nav]` `space = M-C-A-space` | <kbd>Caps</kbd>+<kbd>Space</kbd> |
| Click grid | <kbd>Super</kbd>+<kbd>Ctrl</kbd>+<kbd>.</kbd> (no Alt, so open menus stay open) | `[nav]` and `[nav+alt]` `dot = M-C-dot` | <kbd>Caps</kbd>+<kbd>.</kbd> or <kbd>Caps</kbd>+<kbd>Alt</kbd>+<kbd>.</kbd> |
| Next screen | <kbd>Super</kbd>+<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>↓</kbd> | `[nav+alt]` `k = M-C-A-down` | <kbd>Caps</kbd>+<kbd>Alt</kbd>+<kbd>K</kbd> |
| Previous screen | <kbd>Super</kbd>+<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>↑</kbd> | `[nav+alt]` `i = M-C-A-up` | <kbd>Caps</kbd>+<kbd>Alt</kbd>+<kbd>I</kbd> |

With [keyd](https://github.com/rvaiya/keyd), `capslock = layer(nav)` in `[main]` makes CapsLock the layer
key. If the layer remaps letters (for example IJKL to arrows), release <kbd>Caps</kbd> before typing the
hint or grid letters. Any shortcut can also be changed in the settings below.

## Install

```bash
git clone https://github.com/the16thpythonist/gnome-window-hints
cd gnome-window-hints
make install
```

GNOME Shell picks up a new extension at the next login. Then enable it in the Extensions app.

To try changes without logging out, `make live` copies the extension to a fresh folder and prints
a line for Looking Glass (<kbd>Alt</kbd>+<kbd>F2</kbd>, `lg`) that swaps the running extension for it.

## Settings

No settings window; use `gsettings`:

```bash
S="gsettings --schemadir ~/.local/share/gnome-shell/extensions/window-hints@the16thpythonist.github.io/schemas"
$S set org.gnome.shell.extensions.window-hints show-hints "['<Super>semicolon']"  # shortcut
$S set org.gnome.shell.extensions.window-hints show-grid "['<Super>period']"       # click-grid shortcut
$S set org.gnome.shell.extensions.window-hints hint-chars 'asdfjkl'               # letters, in order (hints and grid)
$S set org.gnome.shell.extensions.window-hints show-titles false                  # letter only
$S set org.gnome.shell.extensions.window-hints dim false                          # no dimming
$S set org.gnome.shell.extensions.window-hints focus-monitor-next "['<Super>bracketright']"  # next screen
$S set org.gnome.shell.extensions.window-hints focus-monitor-prev "['<Super>bracketleft']"   # previous screen
```

Look of the labels on detected targets:

```bash
$S set org.gnome.shell.extensions.window-hints target-style letters    # letters (default) | light | dark | tag
$S set org.gnome.shell.extensions.window-hints target-color '#f6d32d'  # label + outline colour
$S set org.gnome.shell.extensions.window-hints target-text-field-color '#ffffff'
$S set org.gnome.shell.extensions.window-hints target-opacity 45       # pill opacity in %
$S set org.gnome.shell.extensions.window-hints target-outline true     # faint outline around each target
```

`letters`: coloured letters with a dark edge, hardly any background. `light`: see-through pill in the
label colour, dark letters. `dark`: see-through dark pill, letters in the label colour. These three sit
on the click point; `tag` is a solid tag above-left, outside the element. Changes apply the next time
the labels open.

## Tests

```bash
make test
```

Runs the extension in a throwaway headless GNOME Shell with real GTK windows; see
[tests/README.md](tests/README.md).

## Licence

GPL-2.0-or-later.
