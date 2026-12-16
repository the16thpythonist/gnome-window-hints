# Window Hints

A GNOME Shell extension for switching windows without the mouse.

Press <kbd>Super</kbd>+<kbd>J</kbd> and every window on the current workspace gets a letter.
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
- <kbd>Esc</kbd>, a click on empty space or <kbd>Super</kbd>+<kbd>J</kbd> again cancels.
  <kbd>Backspace</kbd> takes back the first of two letters. Clicking a label also works.
- Minimized windows, the dock and the desktop are left out.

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
$S set org.gnome.shell.extensions.window-hints hint-chars 'asdfjkl'               # letters, in order
$S set org.gnome.shell.extensions.window-hints show-titles false                  # letter only
$S set org.gnome.shell.extensions.window-hints dim false                          # no dimming
```

## Tests

```bash
make test
```

Runs the extension in a throwaway headless GNOME Shell with real GTK windows; see
[tests/README.md](tests/README.md).

## Licence

GPL-2.0-or-later.
