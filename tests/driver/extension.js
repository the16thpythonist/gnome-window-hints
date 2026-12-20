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
// The default shortcut, which keyd sends for Caps+Space.
const SHORTCUT = [Clutter.KEY_space, [SUPER, Clutter.KEY_Control_L, Clutter.KEY_Alt_L]];
const ext = () => Main.extensionManager.lookup(UUID);
const overlay = () => ext()?.stateObj?.overlay;
const focusTitle = () => global.display.get_focus_window()?.get_title();
const settings = () => ext().stateObj.getSettings();

async function showHints() {
    key(...SHORTCUT);
    await sleep(300);
    return overlay();
}

const byTitle = (o, title) => o.targets.find(t => t.window.get_title() === title);

function findWindow(title) {
    return global.get_window_actors().map(a => a.meta_window).find(w => w.get_title() === title);
}

async function openWindow(title, ...args) {
    const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
    launcher.setenv('GDK_BACKEND', 'wayland', true);
    launcher.spawnv(['gjs', '-m', `${REPO}/tests/testwin.js`, title, ...args]);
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
    check('the shortcut shows the hints', !!o && !o.closed);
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

    // The shortcut twice closes; Escape closes; unknown letters are ignored.
    o = await showHints();
    key(...SHORTCUT);
    await sleep(300);
    check('the shortcut again closes', o.closed && Main.modalCount === 0 && focusTitle() === 'Alpha');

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

    // Focus the next / previous screen. Left screen: Alpha, Bravo, Charlie;
    // middle screen: only the minimized Echo (skipped); right screen: Golf.
    const mons = [...Main.layoutManager.monitors].sort((a, b) => a.x - b.x);
    check('three test screens, the big one on the left',
        mons.length === 3 && mons[0].x === 0 && mons[0].width === 1920,
        mons.map(m => `${m.index}:${m.x},${m.y} ${m.width}x${m.height}`).join(' '));
    wins.Echo.unminimize();
    await sleep(200);
    wins.Echo.move_resize_frame(false, mons[1].x + 100, mons[1].y + 100, 400, 300);
    await sleep(200);
    wins.Echo.minimize();
    const golf = await openWindow('Golf');
    await sleep(300);
    golf.move_resize_frame(false, mons[2].x + 100, mons[2].y + 100, 600, 400);
    await sleep(300);
    check('test windows on the right screens',
        golf.get_monitor() === mons[2].index && wins.Echo.get_monitor() === mons[1].index &&
        wins.Alpha.get_monitor() === mons[0].index,
        `Golf ${golf.get_monitor()} Echo ${wins.Echo.get_monitor()} Alpha ${wins.Alpha.get_monitor()}`);
    wins.Charlie.activate(global.get_current_time());
    await sleep(200);
    wins.Alpha.activate(global.get_current_time());
    await sleep(200);
    const CTRL = Clutter.KEY_Control_L, ALT = Clutter.KEY_Alt_L;
    key(Clutter.KEY_Down, [SUPER, CTRL, ALT]);
    await sleep(300);
    check('next screen skips one with only a minimized window', focusTitle() === 'Golf', focusTitle());
    key(Clutter.KEY_Down, [SUPER, CTRL, ALT]);
    await sleep(300);
    check('next screen wraps to the most recently used window there', focusTitle() === 'Alpha', focusTitle());
    key(Clutter.KEY_Up, [SUPER, CTRL, ALT]);
    await sleep(300);
    check('previous screen wraps around', focusTitle() === 'Golf', focusTitle());
    key(Clutter.KEY_Up, [SUPER, CTRL, ALT]);
    await sleep(300);
    check('previous screen back to the left one', focusTitle() === 'Alpha', focusTitle());
    golf.delete(global.get_current_time());
    await sleep(500);

    await testGrid();
    await testTargets();
    wins.Alpha.activate(global.get_current_time());
    await sleep(300);

    // Disable / enable.
    Main.extensionManager.disableExtension(UUID);
    await sleep(300);
    key(...SHORTCUT);
    await sleep(300);
    check('disabled: shortcut does nothing', Main.modalCount === 0 && !overlay());
    key(Clutter.KEY_Down, [SUPER, Clutter.KEY_Control_L, Clutter.KEY_Alt_L]);
    await sleep(300);
    check('disabled: screen shortcut does nothing', focusTitle() === 'Alpha', focusTitle());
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

const grid = () => ext()?.stateObj?.grid;

async function showGrid() {
    key(Clutter.KEY_period, [SUPER, Clutter.KEY_Control_L]);
    await sleep(300);
    return grid();
}

async function testGrid() {
    const win = await openWindow('Buttons', 'buttons');
    await sleep(300);
    win.move_resize_frame(false, 300, 150, 900, 600);
    await sleep(300);
    win.activate(global.get_current_time());
    await sleep(400);
    const title = () => win.get_title();

    let g = await showGrid();
    check('grid: shortcut shows the grid', !!g && !g.closed);
    check('grid: no modal grab, the window keeps the keyboard (its open menus stay open)',
        Main.modalCount === 0 && global.display.focus_window === win);
    const fr = rect(win);
    check('grid: covers the focused window',
        g.rect.x === fr.x && g.rect.y === fr.y && g.rect.w === fr.w && g.rect.h === fr.h,
        `${JSON.stringify(g.rect)} vs ${JSON.stringify(fr)}`);
    check('grid: cells fit the window', g.cols >= 10 && g.rows >= 10 && g.cols <= 24 && g.rows <= 24,
        `${g.cols}x${g.rows}`);
    await screenshot('4-grid');

    // Aim at button 9 (bottom right): first letter picks the row.
    const code9 = g.codeAt(fr.x + fr.w * 5 / 6, fr.y + fr.h * 5 / 6);
    type(code9[0]);
    await sleep(200);
    check('grid: first letter picks a row', g.typed === code9[0] && !g.closed, g.typed);
    await screenshot('5-grid-row');
    key(Clutter.KEY_BackSpace);
    await sleep(200);
    check('grid: Backspace takes the row back', g.typed === '' && !g.closed);
    type(code9);
    await sleep(500);
    check('grid: two letters close the grid', g.closed && !grid() && Main.modalCount === 0);
    check('grid: the click lands on the right button', title() === 'Buttons: 9', `${code9} -> ${title()}`);
    const [px, py] = global.get_pointer();
    check('grid: the mouse is in that cell', g.codeAt(px, py) === code9, `${px},${py}`);

    // Middle button.
    g = await showGrid();
    const code5 = g.codeAt(fr.x + fr.w / 2, fr.y + fr.h * 0.55);
    type(code5);
    await sleep(500);
    check('grid: second click on another button', title() === 'Buttons: 5', `${code5} -> ${title()}`);

    // Cancelling.
    g = await showGrid();
    const unusedRow = 'asdfjklghqweruiopzxcvbnm'[g.rows];
    if (unusedRow) {
        type(unusedRow);
        await sleep(200);
        check('grid: a letter beyond the last row is ignored', !g.closed && g.typed === '');
    }
    key(Clutter.KEY_Escape);
    await sleep(300);
    check('grid: Escape closes without clicking', g.closed && Main.modalCount === 0 && title() === 'Buttons: 5');

    g = await showGrid();
    type(code9[0]);
    key(Clutter.KEY_period, [SUPER, Clutter.KEY_Control_L]);
    await sleep(300);
    check('grid: shortcut again closes without clicking', g.closed && Main.modalCount === 0 && title() === 'Buttons: 5');

    g = await showGrid();
    click(10, 10);
    await sleep(300);
    check('grid: a mouse click closes it', g.closed && Main.modalCount === 0);

    win.delete(global.get_current_time());
    await sleep(500);
}

// A stand-in for the screen-targets detector service: answers on a Unix socket
// with boxes at known places of the Buttons window (button 9, button 5 and a
// "text field" on button 1), in screenshot pixels like the real service.
function fakeDetector(path, win, mode) {
    const service = new Gio.SocketService();
    service.add_address(Gio.UnixSocketAddress.new(path), Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT, null);
    const requests = [];
    const held = [];
    service.connect('incoming', (_s, conn) => {
        const input = new Gio.DataInputStream({base_stream: conn.get_input_stream()});
        input.read_line_async(GLib.PRIORITY_DEFAULT, null, (i, res) => {
            const [line] = i.read_line_finish_utf8(res);
            const req = JSON.parse(line);
            requests.push(req);
            if (mode.silent) {
                held.push(conn);  // keep it open, never answer: the extension must time out
                return;
            }
            const f = win.get_frame_rect(), b = win.get_buffer_rect(), s = req.scale;
            const box = (fx, fy) => [((f.x + fx * f.width) - b.x) * s - 10, ((f.y + fy * f.height) - b.y) * s - 10, 20, 20];
            const reply = {ok: true, ms: 5, size: [0, 0], targets: [
                [...box(5 / 6, 5 / 6), 0.9, 'clickable', 'Button'],
                [...box(1 / 2, 0.55), 0.8, 'clickable', 'Button'],
                [...box(1 / 6, 0.25), 0.7, 'text', 'Text Input'],
                // A stacked pair (icon above its name) on button 3: merged into one target.
                [...box(5 / 6, 0.2), 0.6, 'clickable', 'File Icon'],
                [...box(5 / 6, 0.2).map((v, k) => (k === 1 ? v + 22 * s : k === 0 ? v - 10 : k === 2 ? 40 : v)), 0.6, 'clickable', 'Text'],
                // Two list rows of equal width that touch: two targets, not merged.
                [...box(1 / 2, 0.8).map((v, k) => (k === 0 ? v - 30 : k === 2 ? 80 : v)), 0.6, 'clickable', 'Row'],
                [...box(1 / 2, 0.8).map((v, k) => (k === 0 ? v - 30 : k === 1 ? v + 20 : k === 2 ? 80 : v)), 0.6, 'clickable', 'Row'],
                // A link inside a large text field (a URL in a terminal): its own target, class link.
                [...box(1 / 6, 0.45).map((v, k) => (k === 0 ? v - 60 : k === 1 ? v - 40 : k === 2 ? 140 : k === 3 ? 100 : v)), 0.6, 'text', 'Terminal'],
                [...box(1 / 6, 0.45).map((v, k) => (k === 2 ? 60 : k === 3 ? 14 : v)), 0.6, 'link', 'Link'],
            ]};
            conn.get_output_stream().write_all(new TextEncoder().encode(`${JSON.stringify(reply)}\n`), null);
            conn.close(null);
        });
        return true;
    });
    service.start();
    return {requests, stop: () => {
        held.forEach(c => c.close(null));
        service.stop();
        service.close();
        GLib.unlink(path);
    }};
}

const targetsOverlay = () => ext()?.stateObj?.targets;

async function testTargets() {
    const win = await openWindow('Targets', 'buttons');
    await sleep(300);
    win.move_resize_frame(false, 300, 150, 900, 600);
    await sleep(300);
    win.activate(global.get_current_time());
    await sleep(400);
    const title = () => win.get_title();
    const sock = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'fake-detector.sock']);
    settings().set_string('detector-socket', sock);
    const mode = {silent: false};
    const fake = fakeDetector(sock, win, mode);

    // Labels on the detected targets.
    key(Clutter.KEY_period, [SUPER, Clutter.KEY_Control_L]);
    await sleep(1500);
    let t = targetsOverlay();
    check('targets: shortcut asks the detector', fake.requests.length === 1 &&
        GLib.file_test(fake.requests[0].image ?? '', GLib.FileTest.EXISTS), JSON.stringify(fake.requests[0]));
    const [, png] = GLib.file_get_contents(fake.requests[0].image);
    const pngW = new DataView(png.buffer, png.byteOffset, 24).getUint32(16);
    check('targets: the screenshot is sent scaled down', pngW <= 1024 && pngW >= 900, `${pngW} px wide`);
    check('targets: one label per target, stacked pair merged, list rows kept apart, link kept apart from its terminal',
        t && !t.closed && t.labels.length === 8, `${t?.labels.length}`);
    check('targets: text fields are marked', t?.labels.some(l => l.cls === 'text'));
    check('targets: links are marked', t?.labels.filter(l => l.cls === 'link').length === 1);
    await screenshot('6-targets');
    const centred = l => {
        const [x, y] = l.actor.get_transformed_position(), [w, h] = l.actor.get_transformed_size();
        return Math.abs(x + w / 2 - l.x) <= 2 && Math.abs(y + h / 2 - l.y) <= 2;
    };
    check('targets: default style "letters" puts each label on its click point',
        t.labels.filter(centred).length >= 3 && t.labels.every(l => l.actor.get_style().includes('text-shadow')),
        `${t.labels.filter(centred).length} centred`);
    const nine = t.labels.reduce((a, b) => (b.x + b.y > a.x + a.y ? b : a));
    type(nine.hint);
    await sleep(500);
    check('targets: typing a label clicks that target', t.closed && Main.modalCount === 0 && title() === 'Targets: 9',
        `${nine.hint} -> ${title()}`);

    // A link is clicked with Ctrl held.
    {
        const so = ext().stateObj, orig = so._clickAt;
        let got = null;
        so._clickAt = (x, y, ctrl) => {
            got = {x, y, ctrl};     // recorded only: a real click would change the test window
        };
        key(Clutter.KEY_period, [SUPER, Clutter.KEY_Control_L]);
        await sleep(1500);
        const tl = targetsOverlay();
        const link = tl?.labels.find(l => l.cls === 'link');
        if (link)
            type(link.hint);
        await sleep(500);
        so._clickAt = orig;
        check('targets: a link is clicked with Ctrl held', !!link && got?.ctrl === true &&
            Math.abs(got.x - link.x) <= 1 && Math.abs(got.y - link.y) <= 1, JSON.stringify(got));
        key(Clutter.KEY_Escape);
        await sleep(300);
    }

    // Space switches to the grid.
    key(Clutter.KEY_period, [SUPER, Clutter.KEY_Control_L]);
    await sleep(1500);
    t = targetsOverlay();
    key(Clutter.KEY_space);
    await sleep(300);
    check('targets: Space switches to the grid', t?.closed && !!grid() && !targetsOverlay() && Main.modalCount === 0);
    key(Clutter.KEY_Escape);
    await sleep(300);
    check('targets: Esc in the grid closes everything', !grid() && Main.modalCount === 0);

    // Esc closes the targets without clicking.
    key(Clutter.KEY_period, [SUPER, Clutter.KEY_Control_L]);
    await sleep(1500);
    key(Clutter.KEY_Escape);
    await sleep(300);
    check('targets: Esc closes without clicking', !targetsOverlay() && !grid() && Main.modalCount === 0 &&
        title() === 'Targets: 9');

    // Style "tag" and an own colour: labels above-left of the target, outlines in that colour.
    settings().set_string('target-style', 'tag');
    settings().set_string('target-color', '#e01b24');
    key(Clutter.KEY_period, [SUPER, Clutter.KEY_Control_L]);
    await sleep(1500);
    t = targetsOverlay();
    const above = l => l.actor.get_transformed_position()[1] + l.actor.get_transformed_size()[1] <= l.box.y + 4;
    check('targets: style "tag" puts labels above the target', t?.labels.filter(above).length >= 3,
        `${t?.labels.filter(above).length} above`);
    check('targets: label colour setting is used', t?.labels.some(l => l.cls !== 'text' &&
        l.outline.get_style().includes('rgba(224, 27, 36') && l.actor.get_style().includes('rgba(224, 27, 36')));
    await screenshot('6-targets-tag');
    key(Clutter.KEY_Escape);
    await sleep(300);
    settings().reset('target-style');
    settings().reset('target-color');

    // A detector that never answers: the grid opens after the timeout.
    mode.silent = true;
    key(Clutter.KEY_period, [SUPER, Clutter.KEY_Control_L]);
    await sleep(800);
    check('targets: waiting shows the overlay without labels', !!targetsOverlay() && targetsOverlay().labels.length === 0);
    await sleep(2000);
    check('targets: still waiting before the timeout', !!targetsOverlay() && !grid());
    await sleep(2000);
    check('targets: a silent detector falls back to the grid after 4 s', !targetsOverlay() && !!grid());
    key(Clutter.KEY_Escape);
    await sleep(300);

    // No detector at all: the grid opens directly.
    fake.stop();
    key(Clutter.KEY_period, [SUPER, Clutter.KEY_Control_L]);
    await sleep(300);
    check('targets: without the service the grid opens directly', !targetsOverlay() && !!grid());
    key(Clutter.KEY_Escape);
    await sleep(300);
    settings().reset('detector-socket');
    check('targets: no grab left behind', Main.modalCount === 0);

    win.delete(global.get_current_time());
    await sleep(500);
}

// Demo (WH_DEMO_SOCKET set): a real app with the real detector service, for a
// screenshot of how the labels look. Not part of the checks.
async function demoTargets(sock) {
    const before = new Set(global.get_window_actors().map(a => a.meta_window));
    const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE});
    launcher.setenv('GDK_BACKEND', 'wayland', true);
    launcher.spawnv(['nautilus', '--new-window', '/usr/share']);
    let win = null;
    for (let i = 0; i < 100 && !win; i++) {
        await sleep(100);
        win = global.get_window_actors().map(a => a.meta_window)
            .find(w => !before.has(w) && w.get_title() && !w.skip_taskbar && !w.get_title().startsWith('@!'));
    }
    if (!win) {
        log('demo: no window');
        return;
    }
    await sleep(2500);
    win.move_resize_frame(false, 120, 60, 1500, 950);
    win.activate(global.get_current_time());
    await sleep(1500);
    settings().set_string('detector-socket', sock);
    key(Clutter.KEY_period, [SUPER, Clutter.KEY_Control_L]);
    await sleep(3000);
    log(`demo: ${ext().stateObj.targets?.labels.length ?? 0} labels`);
    await screenshot('demo-targets');
    type(ext().stateObj.targets?.labels[0]?.hint[0] ?? 'a');
    await sleep(400);
    await screenshot('demo-targets-typed');
    key(Clutter.KEY_Escape);
    await sleep(400);
    // The same window snapped to the left half and maximised.
    for (const [name, mods, k] of [['tiled', [SUPER], Clutter.KEY_Left], ['max', [SUPER], Clutter.KEY_Up]]) {
        key(k, mods);
        await sleep(1500);
        const f = win.get_frame_rect(), b = win.get_buffer_rect();
        log(`demo ${name}: frame ${f.x},${f.y} ${f.width}x${f.height} buffer ${b.x},${b.y} ${b.width}x${b.height}`);
        key(Clutter.KEY_period, [SUPER, Clutter.KEY_Control_L]);
        await sleep(3000);
        log(`demo ${name}: ${ext().stateObj.targets?.labels.length ?? 0} labels`);
        await screenshot(`demo-targets-${name}`);
        key(Clutter.KEY_Escape);
        await sleep(400);
    }
    settings().reset('detector-socket');
    win.kill();
}

export default class TestDriver extends Extension {
    enable() {
        if (this._started)
            return;
        this._started = true;
        const demo = GLib.getenv('WH_DEMO_SOCKET');
        (demo ? sleep(2500).then(() => {
            const seat = Clutter.get_default_backend().get_default_seat();
            keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
            pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
            return demoTargets(demo);
        }) : run()).catch(e => log(`FAIL driver crashed: ${e}\n${e.stack}`)).finally(() => {
            log('DONE');
            global.context.terminate();
        });
    }

    disable() {}
}
