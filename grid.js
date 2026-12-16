// SPDX-License-Identifier: GPL-2.0-or-later
//
// Click grid: a grid of two-letter cells over the focused window. The first
// letter picks the row, the second the column; then the mouse clicks the
// middle of that cell.

import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {alphabetOf, isShortcut, keyChar} from './util.js';

const CELL_W = 64;   // target cell size in px; the real size fits the window
const CELL_H = 40;
const KEY_COLOR = [0xf6 / 255, 0xd3 / 255, 0x2d / 255];   // same yellow as the hints

export class GridOverlay {
    /**
     * @param {Gio.Settings} settings - the extension settings
     * @param {Meta.Window} win - the window to put the grid on
     * @param {Function} onClick - called with (x, y) in stage coordinates
     * @param {Function} onClosed - called with the overlay once it is closed
     */
    constructor(settings, win, onClick, onClosed) {
        this._settings = settings;
        this._onClick = onClick;
        this._onClosed = onClosed;
        this._typed = '';
        this._signals = [];
        this._closed = false;

        const f = win.get_frame_rect();
        const m = Main.layoutManager.monitors[win.get_monitor()];
        const x = Math.max(f.x, m.x), y = Math.max(f.y, m.y);
        const x2 = Math.min(f.x + f.width, m.x + m.width), y2 = Math.min(f.y + f.height, m.y + m.height);
        const alphabet = alphabetOf(settings.get_string('hint-chars'));
        if (x2 - x < 20 || y2 - y < 20 || alphabet.length < 2) {
            this.close();
            return;
        }
        this._rect = {x, y, w: x2 - x, h: y2 - y};
        const fit = (size, target) => Math.max(2, Math.min(alphabet.length, Math.round(size / target)));
        this._cols = fit(this._rect.w, CELL_W);
        this._rows = fit(this._rect.h, CELL_H);
        this._rowChars = alphabet.slice(0, this._rows);
        this._colChars = alphabet.slice(0, this._cols);

        this._actor = new St.Widget({
            reactive: true,
            x: 0,
            y: 0,
            width: global.stage.width,
            height: global.stage.height,
            opacity: 0,
        });
        this._area = new St.DrawingArea({
            x: this._rect.x,
            y: this._rect.y,
            width: this._rect.w,
            height: this._rect.h,
        });
        this._area.connect('repaint', area => this._draw(area));
        this._actor.add_child(this._area);
        Main.layoutManager.uiGroup.add_child(this._actor);

        this._grab = Main.pushModal(this._actor);
        this._actor.connect('key-press-event', (_a, event) => this._onKeyPress(event));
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

        this._actor.ease({
            opacity: 255,
            duration: 90,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    // For the tests.
    get closed() {
        return this._closed;
    }

    get rect() {
        return this._rect;
    }

    get rows() {
        return this._rows;
    }

    get cols() {
        return this._cols;
    }

    get typed() {
        return this._typed;
    }

    // The two letters of the cell under a stage position, or null.
    codeAt(x, y) {
        const c = Math.floor((x - this._rect.x) / (this._rect.w / this._cols));
        const r = Math.floor((y - this._rect.y) / (this._rect.h / this._rows));
        if (r < 0 || r >= this._rows || c < 0 || c >= this._cols)
            return null;
        return this._rowChars[r] + this._colChars[c];
    }

    _connect(obj, signal, fn) {
        this._signals.push([obj, obj.connect(signal, fn)]);
    }

    _onKeyPress(event) {
        const keysym = event.get_key_symbol();
        if (keysym === Clutter.KEY_Escape || isShortcut(this._settings, 'show-grid', event)) {
            this.close();
            return Clutter.EVENT_STOP;
        }
        if (keysym === Clutter.KEY_BackSpace) {
            this._select('');
            return Clutter.EVENT_STOP;
        }
        const char = keyChar(keysym);
        if (!this._typed && this._rowChars.includes(char)) {
            this._select(char);
        } else if (this._typed && this._colChars.includes(char)) {
            const r = this._rowChars.indexOf(this._typed);
            const c = this._colChars.indexOf(char);
            const x = this._rect.x + (c + 0.5) * this._rect.w / this._cols;
            const y = this._rect.y + (r + 0.5) * this._rect.h / this._rows;
            this.close();
            this._onClick(Math.round(x), Math.round(y));
        }
        return Clutter.EVENT_STOP;   // everything else is ignored
    }

    _select(rowChar) {
        this._typed = rowChar;
        this._area.queue_repaint();
    }

    _draw(area) {
        const cr = area.get_context();
        const [w, h] = area.get_surface_size();
        const cw = w / this._cols, ch = h / this._rows;
        const row = this._typed ? this._rowChars.indexOf(this._typed) : -1;

        // Dim the window; once a row is chosen, dim the other rows more.
        cr.setSourceRGBA(0, 0, 0, 0.28);
        cr.paint();
        if (row >= 0) {
            cr.setSourceRGBA(0, 0, 0, 0.35);
            cr.rectangle(0, 0, w, row * ch);
            cr.rectangle(0, (row + 1) * ch, w, h - (row + 1) * ch);
            cr.fill();
        }

        // Grid lines.
        cr.setSourceRGBA(1, 1, 1, 0.22);
        cr.setLineWidth(1);
        for (let c = 1; c < this._cols; c++) {
            const x = Math.round(c * cw) + 0.5;
            cr.moveTo(x, 0);
            cr.lineTo(x, h);
        }
        for (let r = 1; r < this._rows; r++) {
            const y = Math.round(r * ch) + 0.5;
            cr.moveTo(0, y);
            cr.lineTo(w, y);
        }
        cr.stroke();

        if (row >= 0) {
            cr.setSourceRGBA(...KEY_COLOR, 0.9);
            cr.setLineWidth(2);
            cr.rectangle(1, row * ch + 1, w - 2, ch - 2);
            cr.stroke();
        }

        // Cell codes: row letter in yellow, column letter in white. With a row
        // chosen, only that row shows its column letters, larger.
        const layout = PangoCairo.create_layout(cr);
        const pt = row >= 0 ? Math.min(ch * 0.42, 18) : Math.min(ch * 0.26, cw * 0.17, 12);
        layout.set_font_description(Pango.FontDescription.from_string(`Monospace Bold ${Math.max(7, pt)}`));
        for (let r = 0; r < this._rows; r++) {
            if (row >= 0 && r !== row)
                continue;
            for (let c = 0; c < this._cols; c++) {
                const rc = this._rowChars[r].toUpperCase(), cc = this._colChars[c].toUpperCase();
                layout.set_markup(row >= 0 ? cc
                    : `<span foreground="#f6d32d">${rc}</span>${cc}`, -1);
                const [tw, th] = layout.get_pixel_size();
                const cx = (c + 0.5) * cw, cy = (r + 0.5) * ch;
                const px = 4, py = 1;
                roundedRect(cr, cx - tw / 2 - px, cy - th / 2 - py, tw + 2 * px, th + 2 * py, 4);
                cr.setSourceRGBA(0.12, 0.12, 0.13, 0.88);
                cr.fill();
                cr.setSourceRGBA(1, 1, 1, 1);
                cr.moveTo(cx - tw / 2, cy - th / 2);
                PangoCairo.show_layout(cr, layout);
            }
        }
        cr.$dispose();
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
        this._actor?.destroy();
        this._actor = null;
        this._onClosed?.(this);
    }
}

function roundedRect(cr, x, y, w, h, r) {
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
    cr.closePath();
}
