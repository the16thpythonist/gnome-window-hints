// SPDX-License-Identifier: GPL-2.0-or-later
//
// Test driver for Window Hints. Only ever loaded by tests/run-headless.sh,
// inside a throwaway headless GNOME Shell. It opens real GTK windows, drives
// the extension with virtual input devices, prints "WHTEST PASS/FAIL ..." lines
// and takes screenshots.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const UUID = GLib.getenv('WH_TEST_UUID');
const OUT = GLib.getenv('WH_TEST_OUT');
const REPO = GLib.getenv('WH_TEST_REPO');

const log = msg => console.log(`WHTEST ${msg}`);
const check = (what, ok, detail = '') => log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? ` (${detail})` : ''}`);

const sleep = ms => new Promise(resolve => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    });
});

function screenshot(name) {
    return new Promise(resolve => {
        const file = Gio.File.new_for_path(`${OUT}/${name}.png`);
        const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
        new Shell.Screenshot().screenshot(false, stream, (shooter, res) => {
            try {
                shooter.screenshot_finish(res);
            } catch (e) {
                log(`screenshot ${name} failed: ${e}`);
            }
            stream.close(null);
            resolve();
        });
    });
}

let keyboard, pointer;
const now = () => GLib.get_monotonic_time();

function key(keyval, modifiers = []) {
    for (const m of modifiers)
        keyboard.notify_keyval(now(), m, Clutter.KeyState.PRESSED);
    keyboard.notify_keyval(now(), keyval, Clutter.KeyState.PRESSED);
    keyboard.notify_keyval(now(), keyval, Clutter.KeyState.RELEASED);
    for (const m of [...modifiers].reverse())
        keyboard.notify_keyval(now(), m, Clutter.KeyState.RELEASED);
}

function type(text) {
    for (const ch of text)
        key(Clutter.unicode_to_keysym(ch.codePointAt(0)));
}

function click(x, y) {
    pointer.notify_absolute_motion(now(), x, y);
    pointer.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
    pointer.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
}

const SUPER = Clutter.KEY_Super_L;
const ext = () => Main.extensionManager.lookup(UUID);
const overlay = () => ext()?.stateObj?.overlay;
const focusTitle = () => global.display.get_focus_window()?.get_title();
const settings = () => ext().stateObj.getSettings();

async function showHints() {
    key(Clutter.KEY_j, [SUPER]);
    await sleep(300);
    return overlay();
}

const byTitle = (o, title) => o.targets.find(t => t.window.get_title() === title);

function findWindow(title) {
    return global.get_window_actors().map(a => a.meta_window).find(w => w.get_title() === title);
}

async function openWindow(title) {
    const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
    launcher.setenv('GDK_BACKEND', 'wayland', true);
    launcher.spawnv(['gjs', '-m', `${REPO}/tests/testwin.js`, title]);
    for (let i = 0; i < 50; i++) {
        await sleep(100);
        const w = findWindow(title);
        if (w)
            return w;
    }
    throw new Error(`window ${title} did not appear`);
}

const rect = w => {
    const r = w.get_frame_rect();
    return {x: r.x, y: r.y, w: r.width, h: r.height};
};
const inside = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

async function run() {
    await sleep(2500);
    const seat = Clutter.get_default_backend().get_default_seat();
    keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    Main.overview.hide();
    await sleep(800);

    check('extension is active', ext()?.state === 1, `state ${ext()?.state} ${ext()?.error ?? ''}`);

    // Nothing to hint: no overlay, no grab.
    check('no windows: shortcut shows nothing', !(await showHints()) && Main.modalCount === 0);

    // Layout (bottom to top): Delta (hidden under Bravo), Alpha, Bravo, Charlie;
    // Echo is minimized.
    const layout = {
        Delta: [1100, 250, 400, 300],
        Alpha: [80, 60, 1000, 700],
        Bravo: [900, 120, 1000, 860],
        Charlie: [350, 620, 620, 420],
        Echo: [200, 200, 400, 300],
    };
    const wins = {};
    for (const [title, [x, y, w, h]] of Object.entries(layout)) {
        wins[title] = await openWindow(title);
        await sleep(300);
        wins[title].move_resize_frame(false, x, y, w, h);
        await sleep(200);
        wins[title].activate(global.get_current_time());
        await sleep(200);
    }
    wins.Echo.minimize();
    await sleep(500);
    check('test windows placed', Object.entries(layout).every(([t, [x, y]]) =>
        rect(wins[t]).x === x && rect(wins[t]).y === y), JSON.stringify(Object.keys(wins).map(t => rect(wins[t]))));
    await screenshot('0-windows');

    // Show the hints.
    let o = await showHints();
    check('Super+J shows the hints', !!o && !o.closed);
    check('the hints hold the keyboard', Main.modalCount === 1);
    const titles = (o?.targets ?? []).map(t => t.window.get_title()).sort();
    check('one hint per visible window, none for the minimized one',
        JSON.stringify(titles) === JSON.stringify(['Alpha', 'Bravo', 'Charlie', 'Delta']), titles.join(','));
    const hints = o.targets.map(t => t.hint);
    check('hints are single, distinct letters',
        hints.every(h => h.length === 1) && new Set(hints).size === hints.length, hints.join(''));
    check('hints follow reading order (left to right)', byTitle(o, 'Alpha').hint === 'a', hints.join(''));
    check('the window hidden under another is marked covered',
        byTitle(o, 'Delta').covered && ['Alpha', 'Bravo', 'Charlie'].every(t => !byTitle(o, t).covered));

    // Each label's anchor lies in its own window and in no window above it.
    const stackAbove = {Alpha: ['Bravo', 'Charlie'], Bravo: ['Charlie'], Charlie: []};
    for (const [t, above] of Object.entries(stackAbove)) {
        const tt = byTitle(o, t);
        const ok = inside(rect(wins[t]), tt.cx, tt.cy) && above.every(a => !inside(rect(wins[a]), tt.cx, tt.cy));
        check(`${t}'s hint sits on a visible part of it`, ok, `${Math.round(tt.cx)},${Math.round(tt.cy)}`);
    }
    const rects = o.targets.map(t => t.rect);
    check('labels do not overlap', rects.every((a, i) => rects.every((b, j) => i === j || !overlap(a, b))));
    check('focused window is marked', byTitle(o, 'Charlie').current);
    await screenshot('1-hints');

    // Type Alpha's letter.
    type(byTitle(o, 'Alpha').hint);
    await sleep(300);
    check('typing a hint closes the overlay', o.closed && !overlay() && Main.modalCount === 0);
    check('typing a hint focuses that window', focusTitle() === 'Alpha', focusTitle());
    await sleep(200);

    // Super+J twice closes; Escape closes; unknown letters are ignored.
    o = await showHints();
    key(Clutter.KEY_j, [SUPER]);
    await sleep(300);
    check('Super+J again closes', o.closed && Main.modalCount === 0 && focusTitle() === 'Alpha');

    o = await showHints();
    const unused = 'asdfjklghqweruiopzxcvbnm'.split('').find(c => !o.targets.some(t => t.hint === c));
    type(unused);
    await sleep(200);
    check('a letter without a window is ignored', !o.closed);
    key(Clutter.KEY_Escape);
    await sleep(300);
    check('Escape closes', o.closed && Main.modalCount === 0 && focusTitle() === 'Alpha');

    // Holding Super while typing the letter still works.
    o = await showHints();
    key(Clutter.unicode_to_keysym(byTitle(o, 'Charlie').hint.codePointAt(0)), [SUPER]);
    await sleep(300);
    check('letter typed with Super still held works', o.closed && focusTitle() === 'Charlie', focusTitle());

    // Click on a label, and on empty space.
    o = await showHints();
    const br = byTitle(o, 'Bravo').rect;
    click(br.x + br.w / 2, br.y + br.h / 2);
    await sleep(300);
    check('clicking a label focuses its window', o.closed && focusTitle() === 'Bravo', focusTitle());

    o = await showHints();
    const empty = [[10, 1070], [1910, 1070], [1910, 60]].find(([x, y]) =>
        !o.targets.some(t => inside(t.rect, x, y)));
    click(...empty);
    await sleep(300);
    check('clicking elsewhere closes without switching', o.closed && Main.modalCount === 0 && focusTitle() === 'Bravo');

    // A window behind another can still be chosen.
    o = await showHints();
    type(byTitle(o, 'Delta').hint);
    await sleep(300);
    check('a hidden window can be brought forward', focusTitle() === 'Delta', focusTitle());
    await sleep(200);

    // Two-letter hints when there are more windows than letters.
    settings().set_string('hint-chars', 'ab');
    o = await showHints();
    const two = o.targets.map(t => t.hint).sort().join(',');
    check('two-letter hints when letters run out', two === 'aa,ab,ba,bb', two);
    const target = o.targets.find(t => t.window.get_title() === 'Alpha');
    type(target.hint[0]);
    await sleep(200);
    const shown = o.targets.filter(t => t.actor.visible).length;
    check('first letter hides the labels that no longer match', shown === 2 && !o.closed, `${shown} shown`);
    await screenshot('2-two-letters');
    key(Clutter.KEY_BackSpace);
    await sleep(200);
    check('Backspace brings them back', o.targets.filter(t => t.actor.visible).length === 4);
    type(target.hint);
    await sleep(300);
    check('two letters focus the window', o.closed && focusTitle() === 'Alpha', focusTitle());
    settings().reset('hint-chars');

    // Without titles.
    settings().set_boolean('show-titles', false);
    o = await showHints();
    check('show-titles off: only the letter', o.targets.every(t => t.actor.get_n_children() === 1));
    await screenshot('3-no-titles');
    key(Clutter.KEY_Escape);
    await sleep(200);
    settings().reset('show-titles');

    // A window closing while the hints are shown closes them.
    o = await showHints();
    wins.Delta.delete(global.get_current_time());
    await sleep(800);
    check('a window closing closes the hints', o.closed && Main.modalCount === 0);

    // Disable / enable.
    Main.extensionManager.disableExtension(UUID);
    await sleep(300);
    key(Clutter.KEY_j, [SUPER]);
    await sleep(300);
    check('disabled: shortcut does nothing', Main.modalCount === 0 && !overlay());
    Main.extensionManager.enableExtension(UUID);
    await sleep(300);
    o = await showHints();
    check('re-enabled: shortcut works again', !!o && !o.closed && o.targets.length === 3);
    key(Clutter.KEY_Escape);
    await sleep(200);
    Main.extensionManager.disableExtension(UUID);
    await sleep(200);
    check('no grab left behind', Main.modalCount === 0);
}

export default class TestDriver extends Extension {
    enable() {
        if (this._started)
            return;
        this._started = true;
        run().catch(e => log(`FAIL driver crashed: ${e}\n${e.stack}`)).finally(() => {
            log('DONE');
            global.context.terminate();
        });
    }

    disable() {}
}
