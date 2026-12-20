// SPDX-License-Identifier: GPL-2.0-or-later
//
// Click targets: letters on the clickable elements of the focused window.
//
// The window is captured as a PNG in $XDG_RUNTIME_DIR/window-hints/ and sent to
// a local detector service (screen-targets' st-serve) over a Unix socket. It
// answers with boxes in image pixels; each box gets a label, typing it clicks
// the box's centre. Space switches to the plain grid. Without the service, or
// when it is too slow, the grid opens instead.

import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {KeyGrab, TARGET_STYLES, alphabetOf, keyChar, keysymsOf, makeHints, parseColor, targetStyle} from './util.js';

const TIMEOUT_MS = 4000;
const SHOT_PX = 1024;       // long side of the image sent to the detector (its input size)
const ROW_PX = 14;          // labels within this many px vertically count as one row

export function detectorSocket(settings) {
    return settings.get_string('detector-socket') ||
        GLib.build_filenamev([GLib.get_user_runtime_dir(), 'screen-targets.sock']);
}

/** Whether the detector service is there (its socket exists). */
export function detectorAvailable(settings) {
    return settings.get_boolean('detect-targets') &&
        GLib.file_test(detectorSocket(settings), GLib.FileTest.EXISTS);
}

function intersect(a, b) {
    const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
    const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
    return x2 > x && y2 > y ? {x, y, w: x2 - x, h: y2 - y} : null;
}

const MERGE_GAP = 14;       // px: stacked targets closer than this become one (icon + its name)

/**
 * Merges targets stacked on top of each other that nearly touch, such as a file
 * icon and its name, into one target. The click goes to the middle of the
 * largest part (the icon), not into the gap between them.
 *
 * @param {object[]} boxes - {x, y, w, h, cls} in stage coordinates
 * @returns {object[]} - {x, y (click point), box: {x, y, w, h}, cls}
 */
export function mergeStacked(boxes) {
    const groups = boxes.map(b => ({box: {...b}, parts: [b]}));
    let merged = true;
    while (merged) {
        merged = false;
        outer: for (let i = 0; i < groups.length; i++) {
            for (let j = i + 1; j < groups.length; j++) {
                const a = groups[i].box, b = groups[j].box;
                const gap = Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h);
                const dx = Math.abs((a.x + a.w / 2) - (b.x + b.w / 2));
                // Only an icon over its name (clearly different widths), and
                // never chained: list rows of equal width that touch would
                // otherwise fold a whole sidebar into one target.
                // Never across classes or into a box that contains the other (a
                // link inside a terminal must keep its own target).
                const pa = groups[i].parts, pb = groups[j].parts;
                const pair = pa.length === 1 && pb.length === 1 &&
                    pa[0].cls === 'clickable' && pb[0].cls === 'clickable' && gap >= -2 &&
                    Math.min(a.w, b.w) < 0.7 * Math.max(a.w, b.w);
                if (gap <= MERGE_GAP && dx < 0.25 * Math.max(a.w, b.w) && pair) {
                    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
                    groups[i].box = {x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y};
                    groups[i].parts.push(...groups[j].parts);
                    groups.splice(j, 1);
                    merged = true;
                    break outer;
                }
            }
        }
    }
    return groups.map(g => {
        const main = g.parts.reduce((m, p) => (p.w * p.h > m.w * m.h ? p : m));
        return {
            x: main.x + main.w / 2, y: main.y + main.h / 2, box: g.box,
            cls: g.parts.some(p => p.cls === 'text') ? 'text' : main.cls === 'link' ? 'link' : 'clickable',
        };
    });
}

export class TargetOverlay {
    /**
     * @param {Gio.Settings} settings - the extension settings
     * @param {Meta.Window} win - the focused window
     * @param {object} cb - {click(x, y), grid(win), closed(overlay)}
     */
    constructor(settings, win, cb) {
        this._settings = settings;
        this._win = win;
        this._cb = cb;
        this._typed = '';
        this._labels = [];
        this._signals = [];
        this._closed = false;
        this._timeout = 0;
        this._cancel = new Gio.Cancellable();

        const f = win.get_frame_rect();
        const m = Main.layoutManager.monitors[win.get_monitor()];
        this._rect = intersect({x: f.x, y: f.y, w: f.width, h: f.height},
            {x: m.x, y: m.y, w: m.width, h: m.height}) ?? {x: f.x, y: f.y, w: f.width, h: f.height};
        const b = win.get_buffer_rect();
        this._buffer = {x: b.x, y: b.y, w: b.width, h: b.height};

        this._actor = new St.Widget({
            reactive: true, x: 0, y: 0, width: global.stage.width, height: global.stage.height,
        });
        this._dim = new St.Widget({
            style_class: 'window-hints-targets-dim',
            x: this._rect.x, y: this._rect.y, width: this._rect.w, height: this._rect.h,
        });
        this._actor.add_child(this._dim);
        Main.layoutManager.uiGroup.add_child(this._actor);

        // Keys as shell shortcuts, not a modal grab: the window keeps its focus,
        // so its open menus and dropdowns stay open (see KeyGrab).
        this._keys = new KeyGrab([Clutter.KEY_Escape, Clutter.KEY_space, Clutter.KEY_BackSpace,
            ...keysymsOf(alphabetOf(settings.get_string('hint-chars')))], k => this._onKey(k));
        this._actor.connect('button-release-event', () => {
            this.close();
            return Clutter.EVENT_STOP;
        });
        const close = () => this.close();
        this._connect(win, 'unmanaging', close);
        this._connect(global.workspace_manager, 'active-workspace-changed', close);
        this._connect(Main.overview, 'showing', close);
        this._connect(Main.sessionMode, 'updated', close);
        this._connect(Main.layoutManager, 'monitors-changed', close);

        this._timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TIMEOUT_MS, () => {
            this._timeout = 0;
            if (!this._labels.length)
                this._toGrid();
            return GLib.SOURCE_REMOVE;
        });
        this._detect().catch(e => {
            if (!this._closed) {
                console.warn(`window-hints: target detection failed: ${e.message}`);
                this._toGrid();
            }
        });
    }

    // For the tests.
    get closed() {
        return this._closed;
    }

    get labels() {
        return this._labels;
    }

    get typed() {
        return this._typed;
    }

    _connect(obj, signal, fn) {
        this._signals.push([obj, obj.connect(signal, fn)]);
    }

    async _detect() {
        const dir = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'window-hints']);
        GLib.mkdir_with_parents(dir, 0o700);
        const path = GLib.build_filenamev([dir, 'targets.png']);
        const t0 = GLib.get_monotonic_time();
        let imgW;
        try {
            imgW = this._smallShot(path);
        } catch (e) {
            console.debug(`window-hints: small screenshot failed (${e.message}), using a full one`);
            await this._screenshot(path);
            [imgW] = this._pngSize(path);
        }
        this._shotMs = Math.round((GLib.get_monotonic_time() - t0) / 1000);
        if (this._closed)
            return;
        const scale = imgW / this._buffer.w;
        const reply = await this._ask({image: path, scale, window: this._windowInfo()});
        if (this._closed)
            return;
        if (!reply.ok)
            throw new Error(reply.error ?? 'detector error');
        this._show(reply.targets, scale, reply.ms);
    }

    // Facts about the window, sent along for the detector's debug log (--keep).
    _windowInfo() {
        const w = this._win, f = w.get_frame_rect(), b = this._buffer, mon = w.get_monitor();
        const wa = Main.layoutManager.getWorkAreaForMonitor(mon);
        return {
            app: w.get_wm_class() ?? '', x11: w.get_client_type() === Meta.WindowClientType.X11,
            frame: [f.x, f.y, f.width, f.height], buffer: [b.x, b.y, b.w, b.h],
            workarea: [wa.x, wa.y, wa.width, wa.height], monitor_scale: global.display.get_monitor_scale(mon),
            source: this._srcSize ?? null, visible: [this._rect.x, this._rect.y, this._rect.w, this._rect.h],
        };
    }

    // The window's image straight from the compositor, scaled down to the
    // detector's input size before it is encoded: encoding and decoding a
    // full-resolution PNG took most of the time. Returns the image width.
    _smallShot(path) {
        const surface = this._win.get_compositor_private().get_image(null);
        if (!surface)
            throw new Error('no window image');
        const sw = surface.getWidth(), sh = surface.getHeight();
        this._srcSize = [sw, sh];
        const f = Math.min(1, SHOT_PX / Math.max(sw, sh));
        const tw = Math.max(1, Math.round(sw * f)), th = Math.max(1, Math.round(sh * f));
        const out = new Cairo.ImageSurface(Cairo.Format.RGB24, tw, th);
        const cr = new Cairo.Context(out);
        cr.scale(tw / sw, th / sh);
        cr.setSourceSurface(surface, 0, 0);
        cr.getSource().setFilter(Cairo.Filter.GOOD);
        cr.paint();
        cr.$dispose();
        out.writeToPNG(path);
        out.finish();
        surface.finish();
        return tw;
    }

    _screenshot(path) {
        return new Promise((resolve, reject) => {
            const stream = Gio.File.new_for_path(path).replace(null, false, Gio.FileCreateFlags.NONE, null);
            new Shell.Screenshot().screenshot_window(true, false, stream, (shooter, res) => {
                try {
                    shooter.screenshot_window_finish(res);
                    stream.close(null);
                    resolve();
                } catch (e) {
                    stream.close(null);
                    reject(e);
                }
            });
        });
    }

    // Width and height from the PNG header (bytes 16..23), without decoding it.
    _pngSize(path) {
        const [, bytes] = GLib.file_get_contents(path);
        const v = new DataView(bytes.buffer, bytes.byteOffset, 24);
        return [v.getUint32(16), v.getUint32(20)];
    }

    _ask(request) {
        return new Promise((resolve, reject) => {
            const client = new Gio.SocketClient();
            const addr = Gio.UnixSocketAddress.new(detectorSocket(this._settings));
            client.connect_async(addr, this._cancel, (c, res) => {
                let conn;
                try {
                    conn = c.connect_finish(res);
                } catch (e) {
                    reject(e);
                    return;
                }
                const out = conn.get_output_stream();
                const data = new TextEncoder().encode(`${JSON.stringify(request)}\n`);
                out.write_all_async(data, GLib.PRIORITY_DEFAULT, this._cancel, (o, r) => {
                    try {
                        o.write_all_finish(r);
                    } catch (e) {
                        reject(e);
                        return;
                    }
                    const input = new Gio.DataInputStream({base_stream: conn.get_input_stream()});
                    input.read_line_async(GLib.PRIORITY_DEFAULT, this._cancel, (i, r2) => {
                        try {
                            const [line] = i.read_line_finish_utf8(r2);
                            conn.close(null);
                            resolve(JSON.parse(line ?? '{}'));
                        } catch (e) {
                            reject(e);
                        }
                    });
                });
            });
        });
    }

    _show(targets, scale, ms) {
        const r = this._rect;
        // Boxes in stage coordinates, inside the visible part of the window.
        const boxes = targets.map(([x, y, w, h, , cls]) => ({
            x: this._buffer.x + x / scale, y: this._buffer.y + y / scale, w: w / scale, h: h / scale, cls,
        })).filter(bx => {
            const cx = bx.x + bx.w / 2, cy = bx.y + bx.h / 2;
            return cx >= r.x && cx < r.x + r.w && cy >= r.y && cy < r.y + r.h;
        });
        const pts = mergeStacked(boxes);
        if (!pts.length) {
            this._toGrid();
            return;
        }
        pts.sort((a, b) => Math.floor(a.y / ROW_PX) - Math.floor(b.y / ROW_PX) || a.x - b.x);
        const hints = makeHints(pts.length, this._settings.get_string('hint-chars'));
        this._labels = pts.map((p, i) => ({...p, hint: hints[i]})).filter(p => p.hint);
        const set = this._settings;
        const style = TARGET_STYLES.includes(set.get_string('target-style')) ? set.get_string('target-style') : 'letters';
        const opacity = set.get_int('target-opacity') / 100;
        const looks = {
            clickable: targetStyle(style, parseColor(set.get_string('target-color')) ?? [246, 211, 45], opacity),
            text: targetStyle(style, parseColor(set.get_string('target-text-field-color')) ?? [255, 255, 255], opacity),
            link: targetStyle(style, parseColor(set.get_string('target-link-color')) ?? [126, 231, 135], opacity),
        };
        const look = cls => looks[cls] ?? looks.clickable;
        // Faint outlines first, so every label lies above every outline.
        const outline = set.get_boolean('target-outline');
        for (const p of this._labels) {
            p.outline = new St.Widget({
                style_class: 'window-hints-target-box',
                style: look(p.cls).outline,
                x: Math.round(p.box.x), y: Math.round(p.box.y),
                width: Math.round(p.box.w), height: Math.round(p.box.h),
                visible: outline,
            });
            this._actor.add_child(p.outline);
        }
        this._outline = outline;
        for (const p of this._labels) {
            p.actor = new St.Label({
                style_class: `window-hints-target ${style}`,
                style: look(p.cls).label,
                text: p.hint.toUpperCase(),
            });
            if (p.cls === 'text')
                p.actor.add_style_class_name('text-field');
            this._actor.add_child(p.actor);
            const [, w] = p.actor.get_preferred_width(-1);
            const [, h] = p.actor.get_preferred_height(w);
            // tag: just above-left of the target, outside it, so its content
            // stays readable. Others: on the click point. Kept inside the window.
            const [x, y] = style === 'tag' ? [p.box.x - 3, p.box.y - h + 3] : [p.x - w / 2, p.y - h / 2];
            const tx = Math.min(Math.max(r.x, x), r.x + r.w - w);
            const ty = Math.min(Math.max(r.y, y), r.y + r.h - h);
            p.actor.set_position(Math.round(tx), Math.round(ty));
        }
        console.debug(`window-hints: ${this._labels.length} targets, screenshot ${this._shotMs} ms, detector ${ms} ms`);
    }

    _onKey(keysym) {
        if (this._closed)
            return;
        if (keysym === Clutter.KEY_Escape) {
            this.close();
            return;
        }
        if (keysym === Clutter.KEY_space) {
            this._toGrid();
            return;
        }
        if (keysym === Clutter.KEY_BackSpace) {
            this._setTyped(this._typed.slice(0, -1));
            return;
        }
        const char = keyChar(keysym);
        if (!char || !this._labels.length)
            return;
        const typed = this._typed + char;
        const matches = this._labels.filter(p => p.hint.startsWith(typed));
        if (matches.length === 1 && matches[0].hint === typed) {
            const {x, y} = matches[0];
            this.close();
            // Links in terminals and editors only open with Ctrl+click.
            this._cb.click(Math.round(x), Math.round(y), matches[0].cls === 'link');
        } else if (matches.length) {
            this._setTyped(typed);
        }
    }

    _setTyped(typed) {
        this._typed = typed;
        for (const p of this._labels) {
            p.actor.visible = p.hint.startsWith(typed);
            p.outline.visible = this._outline && p.actor.visible;
            if (p.actor.visible)
                p.actor.clutter_text.set_markup(typed
                    ? `<span fgalpha="35%">${typed.toUpperCase()}</span>${p.hint.slice(typed.length).toUpperCase()}`
                    : p.hint.toUpperCase());
        }
    }

    _toGrid() {
        const win = this._win;
        this.close();
        this._cb.grid(win);
    }

    close() {
        if (this._closed)
            return;
        this._closed = true;
        this._cancel.cancel();
        if (this._timeout)
            GLib.source_remove(this._timeout);
        this._timeout = 0;
        for (const [obj, id] of this._signals)
            obj.disconnect(id);
        this._signals = [];
        this._keys?.release();
        this._keys = null;
        this._actor?.destroy();
        this._actor = null;
        this._cb.closed?.(this);
    }
}
