# Headless tests

```bash
make test        # or: tests/run-headless.sh
```

`run-headless.sh` starts a separate GNOME Shell with `--headless --virtual-monitor 1920x1080`
on its own D-Bus session, with its own settings database, data and runtime directories.
Nothing in your running session changes, and you don't need to log out.

The shell loads Window Hints (the repository, symlinked) and the test driver in `driver/`.
The driver opens five GTK windows (`testwin.js`, needs `gjs` and GTK 4), stacks them so that
one is partly covered, one is completely hidden and one is minimized, and then uses virtual
keyboard and pointer devices to check:

- one hint per visible window, none for the minimized one; single distinct letters in reading order
- every label on a visible part of its window, labels never overlapping, the hidden window marked
- typing a letter (also with Super still held), clicking a label, the shortcut again, Esc, a click on
  empty space, and letters that match nothing
- two-letter hints, fading of non-matching labels, Backspace
- titles off, a window closing while the hints are shown
- the click grid: it covers the focused window, first letter picks a row, Backspace, and two letters
  click real GTK buttons in a test window (`testwin.js <title> buttons`); Esc, the shortcut and a
  mouse click close it without clicking
- disable and re-enable, and that no keyboard grab is left behind

It prints one `PASS` or `FAIL` line per check, then quits the shell. Screenshots and the full
shell log are written to `tests/out/`.

**Why the environment is set before `dbus-run-session`:** services that the private bus
starts on demand, such as dconf, inherit the environment of `dbus-run-session`. If
`XDG_CONFIG_HOME` were only changed inside the session, the test settings would end up in
your real settings database.
