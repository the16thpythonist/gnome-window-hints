// SPDX-License-Identifier: GPL-2.0-or-later
//
// Window Hints: press a shortcut (Super+Ctrl+Alt+Space by default) and every window on the
// current workspace gets a letter, placed in the middle of the largest part of
// the window that is actually visible. Typing the letter focuses that window.
// Two more shortcuts move the focus to the next screen to the left or right.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {GridOverlay} from './grid.js';
import {TargetOverlay, detectorAvailable} from './targets.js';
import {isShortcut, keyChar, makeHints} from './util.js';

export {makeHints};

const HINT_TYPES = new Set([
    Meta.WindowType.NORMAL,
    Meta.WindowType.DIALOG,
    Meta.WindowType.MODAL_DIALOG,
]);
const GAP = 6;            // px between labels that were pushed apart
const MIN_FRAGMENT = 24;  // visible slivers thinner than this are ignored
const ICON_SIZE = 24;

// ---------------------------------------------------------------- geometry

function intersect(a, b) {
    const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
    const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
    return x2 > x && y2 > y ? {x, y, w: x2 - x, h: y2 - y} : null;
}

// a minus b, as up to four rectangles.
function subtract(a, b) {
    const i = intersect(a, b);
    if (!i)
        return [a];
    const out = [];
    if (i.y > a.y)
        out.push({x: a.x, y: a.y, w: a.w, h: i.y - a.y});
    if (i.y + i.h < a.y + a.h)
        out.push({x: a.x, y: i.y + i.h, w: a.w, h: a.y + a.h - i.y - i.h});
    if (i.x > a.x)
        out.push({x: a.x, y: i.y, w: i.x - a.x, h: i.h});
    if (i.x + i.w < a.x + a.w)
        out.push({x: i.x + i.w, y: i.y, w: a.x + a.w - i.x - i.w, h: i.h});
    return out;
}

const rectOf = r => ({x: r.x, y: r.y, w: r.width, h: r.height});
const area = r => r.w * r.h;
const contains = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

// ---------------------------------------------------------------- overlay

class HintOverlay {
    constructor(settings, onClosed) {
        this._settings = settings;
        this._onClosed = onClosed;
        this._typed = '';
        this._targets = [];
        this._signals = [];
        this._closed = false;

        this._actor = new St.Widget({
            style_class: 'window-hints-overlay',
            reactive: true,
            x: 0,
            y: 0,
            width: global.stage.width,
            height: global.stage.height,
            opacity: 0,
        });
        if (settings.get_boolean('dim'))
            this._actor.add_style_class_name('dim');
        Main.layoutManager.uiGroup.add_child(this._actor);

        this._buildTargets();
        if (this._targets.length === 0) {
            this.close();
            return;
        }

        this._grab = Main.pushModal(this._actor);
        this._actor.connect('key-press-event', (_a, event) => this._onKeyPress(event));
        this._actor.connect('button-release-event', (_a, event) => this._onClick(event));

        const close = () => this.close();
        this._connect(global.display, 'window-created', close);
        this._connect(global.workspace_manager, 'active-workspace-changed', close);
        this._connect(Main.overview, 'showing', close);
        this._connect(Main.sessionMode, 'updated', close);
        this._connect(Main.layoutManager, 'monitors-changed', close);
        for (const t of this._targets)
            this._connect(t.window, 'unmanaging', close);

        this._actor.ease({
            opacity: 255,
            duration: 90,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    get targets() {
        return this._targets;
    }

    get closed() {
        return this._closed;
    }

    _connect(obj, signal, fn) {
        this._signals.push([obj, obj.connect(signal, fn)]);
    }

    _buildTargets() {
        const workspace = global.workspace_manager.get_active_workspace();
        // Bottom to top.
        const visible = global.get_window_actors()
            .map(a => a.meta_window)
            .filter(w => w && !w.minimized && w.showing_on_its_workspace() &&
                w.located_on_workspace(workspace) &&
                w.get_window_type() !== Meta.WindowType.DESKTOP);

        const monitors = Main.layoutManager.monitors.map(m =>
            ({x: m.x, y: m.y, w: m.width, h: m.height}));
        const panel = Main.layoutManager.panelBox;
        const chrome = panel?.visible
            ? [{x: panel.x, y: panel.y, w: panel.width, h: panel.height}] : [];
        const focused = global.display.get_focus_window();
        const tracker = Shell.WindowTracker.get_default();

        const targets = [];
        visible.forEach((win, i) => {
            if (!HINT_TYPES.has(win.get_window_type()) || win.skip_taskbar ||
                win.is_attached_dialog() || win.get_title()?.startsWith('@!'))
                return;   // '@!' marks the Desktop Icons (DING) window

            const frame = rectOf(win.get_frame_rect());
            let region = monitors.map(m => intersect(frame, m)).filter(Boolean);
            const above = [...visible.slice(i + 1).map(w => rectOf(w.get_frame_rect())), ...chrome];
            for (const cover of above)
                region = region.flatMap(r => subtract(r, cover));
            region = region.filter(r => r.w >= MIN_FRAGMENT && r.h >= MIN_FRAGMENT);

            const best = region.reduce((a, b) => (!a || area(b) > area(a) ? b : a), null);
            const anchor = best ?? (intersect(frame, monitors[win.get_monitor()] ?? frame) ?? frame);
            targets.push({
                window: win,
                app: tracker.get_window_app(win),
                covered: !best,
                current: win === focused,
                cx: anchor.x + anchor.w / 2,
                cy: anchor.y + anchor.h / 2,
                monitor: monitors[win.get_monitor()] ?? monitors[0],
            });
        });

        // Hand out letters in reading order: left to right, then top to bottom.
        targets.sort((a, b) => a.cx - b.cx || a.cy - b.cy);
        const hints = makeHints(targets.length, this._settings.get_string('hint-chars'));
        targets.forEach((t, i) => {
            t.hint = hints[i];
        });
        this._targets = targets.filter(t => t.hint);

        for (const t of this._targets)
            this._createLabel(t);
        this._layoutLabels();
    }

    _createLabel(t) {
        const showTitle = this._settings.get_boolean('show-titles');
        const box = new St.BoxLayout({style_class: 'window-hints-label'});
        if (t.covered) {
            // Outline where the hidden window is, so its label is not read as
            // belonging to the window on top.
            box.add_style_class_name('covered');
            const f = t.window.get_frame_rect();
            t.outline = new St.Widget({
                style_class: 'window-hints-outline',
                x: f.x, y: f.y, width: f.width, height: f.height,
            });
            this._actor.insert_child_at_index(t.outline, 0);
        }
        if (t.current)
            box.add_style_class_name('current');
        if (!showTitle)
            box.add_style_class_name('no-title');

        t.keyLabel = new St.Label({
            style_class: 'window-hints-key',
            y_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(t.keyLabel);

        if (showTitle) {
            if (t.app) {
                box.add_child(new St.Bin({
                    child: t.app.create_icon_texture(ICON_SIZE),
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            }
            const title = new St.Label({
                style_class: 'window-hints-title',
                text: t.window.get_title() || t.app?.get_name() || '',
                y_align: Clutter.ActorAlign.CENTER,
            });
            title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            box.add_child(title);
        }
        t.actor = box;
        this._actor.add_child(box);
        this._updateLabel(t);
    }

    _updateLabel(t) {
        const show = s => GLib.markup_escape_text(s.toUpperCase(), -1);
        const typed = this._typed;
        t.keyLabel.clutter_text.set_markup(
            `<span fgalpha="35%">${show(typed)}</span>${show(t.hint.slice(typed.length))}`);
    }

    // Centre each label on its anchor, keep it on its monitor, then push
    // overlapping labels down until they no longer overlap.
    _layoutLabels() {
        const boxes = this._targets.map(t => {
            const [, w] = t.actor.get_preferred_width(-1);
            const [, h] = t.actor.get_preferred_height(w);
            const m = t.monitor;
            const x = Math.max(m.x, Math.min(t.cx - w / 2, m.x + m.w - w));
            const y = Math.max(m.y, Math.min(t.cy - h / 2, m.y + m.h - h));
            return {t, r: {x: Math.round(x), y: Math.round(y), w, h}};
        }).sort((a, b) => a.r.y - b.r.y || a.r.x - b.r.x);

        const placed = [];
        for (const {t, r} of boxes) {
            for (let n = 0; n < 50; n++) {
                const hit = placed.find(p =>
                    intersect({x: p.x - GAP, y: p.y - GAP, w: p.w + 2 * GAP, h: p.h + 2 * GAP}, r));
                if (!hit)
                    break;
                r.y = hit.y + hit.h + GAP;
            }
            const m = t.monitor;
            if (r.y + r.h > m.y + m.h)
                r.y = m.y + m.h - r.h;
            placed.push(r);
            t.rect = r;
            t.actor.set_position(r.x, r.y);
        }
    }

    _onKeyPress(event) {
        const keysym = event.get_key_symbol();

        if (keysym === Clutter.KEY_Escape) {
            this.close();
            return Clutter.EVENT_STOP;
        }
        const char = keyChar(keysym);
        if (isShortcut(this._settings, 'show-hints', event)) {
            this.close();
            return Clutter.EVENT_STOP;
        }
        if (keysym === Clutter.KEY_BackSpace) {
            this._setTyped(this._typed.slice(0, -1));
            return Clutter.EVENT_STOP;
        }

        if (!char)
            return Clutter.EVENT_STOP;   // modifiers and other keys: ignore
        const typed = this._typed + char;
        const matches = this._targets.filter(t => t.hint.startsWith(typed));
        if (matches.length === 1 && matches[0].hint === typed)
            this._choose(matches[0], event.get_time());
        else if (matches.length > 0)
            this._setTyped(typed);
        return Clutter.EVENT_STOP;
    }

    _setTyped(typed) {
        this._typed = typed;
        for (const t of this._targets) {
            t.actor.visible = t.hint.startsWith(typed);
            if (t.outline)
                t.outline.visible = t.actor.visible;
            this._updateLabel(t);
        }
    }

    _onClick(event) {
        const [x, y] = event.get_coords();
        const t = this._targets.find(tt => tt.actor.visible && tt.rect && contains(tt.rect, x, y));
        if (t)
            this._choose(t, event.get_time());
        else
            this.close();
        return Clutter.EVENT_STOP;
    }

    _choose(t, time) {
        const win = t.window;
        this.close();
        Main.activateWindow(win, time);
    }

    close() {
        if (this._closed)
            return;
        this._closed = true;
        for (const [obj, id] of this._signals)
            obj.disconnect(id);
        this._signals = [];
        if (this._grab) {
            Main.popModal(this._grab);
            this._grab = null;
        }
        this._actor.destroy();
        this._targets = [];
        this._onClosed?.(this);
    }
}

// ---------------------------------------------------------------- extension

export default class WindowHintsExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._overlay = null;
        Main.wm.addKeybinding('show-hints', this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL,
            () => this.toggle());
        this._grid = null;
        this._targets = null;
        // Clicks on the grid go through this virtual pointer: the extension runs
        // inside the compositor, so it can click like a real mouse.
        this._pointer = Clutter.get_default_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        this._keyboard = Clutter.get_default_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        Main.wm.addKeybinding('show-grid', this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL,
            () => this.toggleGrid());
        for (const [name, step] of [['focus-monitor-next', 1], ['focus-monitor-prev', -1]]) {
            Main.wm.addKeybinding(name, this._settings,
                Meta.KeyBindingFlags.NONE,
                Shell.ActionMode.NORMAL,
                () => this.focusMonitor(step));
        }
    }

    disable() {
        Main.wm.removeKeybinding('show-hints');
        Main.wm.removeKeybinding('focus-monitor-next');
        Main.wm.removeKeybinding('focus-monitor-prev');
        Main.wm.removeKeybinding('show-grid');
        this._overlay?.close();
        this._overlay = null;
        this._grid?.close();
        this._grid = null;
        this._targets?.close();
        this._targets = null;
        if (this._clickSource)
            GLib.source_remove(this._clickSource);
        this._clickSource = 0;
        this._pointer = null;
        this._keyboard = null;
        this._settings = null;
    }

    // Also used by the tests.
    get overlay() {
        return this._overlay;
    }

    get grid() {
        return this._grid;
    }

    get targets() {
        return this._targets;
    }

    // Caps+Alt+.: letters on the detected click targets of the focused window
    // when the detector service runs, else the grid. Space in the targets
    // overlay switches to the grid.
    toggleGrid() {
        if (this._grid || this._targets) {
            this._grid?.close();
            this._targets?.close();
            return;
        }
        const win = global.display.get_focus_window();
        if (!win)
            return;
        if (!detectorAvailable(this._settings)) {
            this._openGrid(win);
            return;
        }
        const t = new TargetOverlay(this._settings, win, {
            click: (x, y, ctrl) => this._clickAt(x, y, ctrl),
            grid: w => this._openGrid(w),
            closed: o => {
                if (this._targets === o)
                    this._targets = null;
            },
        });
        if (!t.closed)
            this._targets = t;
    }

    // Grid over a window; typing a cell's two letters clicks there.
    _openGrid(win) {
        if (this._grid)
            return;
        const grid = new GridOverlay(this._settings, win, (x, y) => this._clickAt(x, y), g => {
            if (this._grid === g)
                this._grid = null;
        });
        if (!grid.closed)
            this._grid = grid;
    }

    // Moves the mouse to (x, y) and left-clicks, a moment after the grid has
    // let go of the input so the click reaches the window below.
    // With ctrl, Control is held during the click (links in terminals and
    // editors open only with Ctrl+click).
    _clickAt(x, y, ctrl = false) {
        if (this._clickSource)
            GLib.source_remove(this._clickSource);
        this._clickSource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 30, () => {
            this._clickSource = 0;
            const t = GLib.get_monotonic_time();
            this._pointer.notify_absolute_motion(t, x, y);
            if (ctrl)
                this._keyboard.notify_keyval(t, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
            this._pointer.notify_button(t, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
            this._pointer.notify_button(t, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
            if (ctrl)
                this._keyboard.notify_keyval(t, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
            return GLib.SOURCE_REMOVE;
        });
    }

    /**
     * Focuses the most recently used window on the next screen to the right
     * (step 1) or left (step -1) of the focused one, wrapping around. Screens
     * with no window on the current workspace are skipped.
     *
     * @param {number} step - 1 or -1
     */
    focusMonitor(step) {
        const order = [...Main.layoutManager.monitors]
            .sort((a, b) => a.x - b.x || a.y - b.y)
            .map(m => m.index);
        if (order.length < 2)
            return;
        const focused = global.display.get_focus_window();
        const pos = Math.max(0, order.indexOf(focused?.get_monitor() ?? global.display.get_current_monitor()));
        const workspace = global.workspace_manager.get_active_workspace();
        // Most recently used first.
        const windows = global.display.get_tab_list(Meta.TabList.NORMAL, workspace)
            .filter(w => !w.minimized && !w.get_title()?.startsWith('@!'));
        for (let i = 1; i < order.length; i++) {
            const monitor = order[((pos + step * i) % order.length + order.length) % order.length];
            const win = windows.find(w => w.get_monitor() === monitor);
            if (win) {
                win.activate(global.get_current_time());
                return;
            }
        }
    }

    toggle() {
        if (this._overlay) {
            this._overlay.close();
            return;
        }
        const overlay = new HintOverlay(this._settings, o => {
            if (this._overlay === o)
                this._overlay = null;
        });
        if (!overlay.closed)
            this._overlay = overlay;
    }
}
