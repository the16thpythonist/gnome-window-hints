// SPDX-License-Identifier: GPL-2.0-or-later
// A plain GTK window with a big title, opened by the test driver.
//   gjs -m tests/testwin.js <title>
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import system from 'system';

const title = system.programArgs[0] ?? 'Test window';
Gtk.init();
const loop = GLib.MainLoop.new(null, false);
const win = new Gtk.Window({title, default_width: 500, default_height: 400});
const label = new Gtk.Label();
label.set_markup(`<span size="xx-large" weight="bold">${GLib.markup_escape_text(title, -1)}</span>`);
win.set_child(label);
win.connect('close-request', () => {
    loop.quit();
    return false;
});
win.present();
loop.run();
