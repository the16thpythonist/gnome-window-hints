// SPDX-License-Identifier: GPL-2.0-or-later
// A plain GTK window with a big title, opened by the test driver.
//   gjs -m tests/testwin.js <title>
//   gjs -m tests/testwin.js <title> buttons   (3x3 buttons; a click sets the
//                                              title to '<title>: <number>')
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import system from 'system';

const title = system.programArgs[0] ?? 'Test window';
Gtk.init();
const loop = GLib.MainLoop.new(null, false);
const win = new Gtk.Window({title, default_width: 500, default_height: 400});
if (system.programArgs[1] === 'buttons') {
    const grid = new Gtk.Grid({row_homogeneous: true, column_homogeneous: true});
    for (let n = 1; n <= 9; n++) {
        const button = new Gtk.Button({label: String(n), hexpand: true, vexpand: true});
        button.connect('clicked', () => win.set_title(`${title}: ${n}`));
        grid.attach(button, (n - 1) % 3, Math.floor((n - 1) / 3), 1, 1);
    }
    win.set_child(grid);
} else {
    const label = new Gtk.Label();
    label.set_markup(`<span size="xx-large" weight="bold">${GLib.markup_escape_text(title, -1)}</span>`);
    win.set_child(label);
}
win.connect('close-request', () => {
    loop.quit();
    return false;
});
win.present();
loop.run();
