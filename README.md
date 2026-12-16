# Window Hints

A GNOME Shell extension for switching windows without the mouse.

Press <kbd>Super</kbd>+<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Space</kbd> and every window on the current workspace gets a letter.
That combination is awkward on purpose: it is meant to be sent by a key remapper. With
[keyd](https://github.com/rvaiya/keyd) and CapsLock as a layer, add `space = M-C-A-space` to the layer
so that <kbd>Caps</kbd>+<kbd>Space</kbd> shows the hints. Release <kbd>Caps</kbd> before typing the letter
if the layer remaps letters (e.g. IJKL to arrows).
Type the letter and that window comes to the front.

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

<kbd>Super</kbd>+<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>.</kbd> (with keyd: `dot = M-C-A-dot` in a layer, e.g.
<kbd>Caps</kbd>+<kbd>Alt</kbd>+<kbd>.</kbd>) puts a grid over the focused window. Every cell has two
letters: the first (yellow) picks the row, the second the column. After the second letter the grid
closes and the mouse clicks the middle of that cell, like a real click.

![Click grid over a window](docs/grid.png)

- Cells are about 64 × 40 px, at most 24 per row and column (the number of hint letters).
- After the first letter only that row is shown, with large column letters. <kbd>Backspace</kbd>
  goes back to all rows; <kbd>Esc</kbd>, the shortcut again or a mouse click closes the grid
  without clicking.
- The mouse stays where it clicked.

## Focus another screen

With more than one screen, <kbd>Super</kbd>+<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>↓</kbd> focuses the
next screen to the right and <kbd>Super</kbd>+<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>↑</kbd> the one to the
left, wrapping around. The window you used last on that screen comes to the front; screens without a
window on the current workspace are skipped.

Works on GNOME Shell 50, Wayland and X11.

## Install

```bash
make install
```

GNOME Shell picks up a new extension at the next login. Then enable it in the Extensions app.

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

## Tests

```bash
make test
```

Runs the extension in a throwaway headless GNOME Shell with real GTK windows; see
[tests/README.md](tests/README.md).

## Licence

GPL-2.0-or-later.
