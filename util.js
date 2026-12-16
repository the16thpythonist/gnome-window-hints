// SPDX-License-Identifier: GPL-2.0-or-later
//
// Keyboard helpers shared by the window hints and the click grid.

import Clutter from 'gi://Clutter';

// Parses an accelerator like '<Super>j' into a keysym and modifier masks, so a
// shortcut can close its overlay again while the overlay holds the keyboard.
export function parseAccelerator(accel) {
    const mods = {
        super: Clutter.ModifierType.SUPER_MASK | Clutter.ModifierType.MOD4_MASK,
        control: Clutter.ModifierType.CONTROL_MASK,
        primary: Clutter.ModifierType.CONTROL_MASK,
        ctrl: Clutter.ModifierType.CONTROL_MASK,
        alt: Clutter.ModifierType.MOD1_MASK,
        shift: Clutter.ModifierType.SHIFT_MASK,
    };
    const m = /^((?:<[^>]+>)*)(.+)$/.exec(accel ?? '');
    if (!m)
        return null;
    const masks = [...m[1].matchAll(/<([^>]+)>/g)].map(x => mods[x[1].toLowerCase()] ?? 0);
    const name = m[2];
    const keysym = Clutter[`KEY_${name}`] ?? Clutter[`KEY_${name.toLowerCase()}`];
    return keysym ? {keysym, masks} : null;
}

// Lower-case character of a key, or '' for keys without one.
export function keyChar(keysym) {
    const code = Clutter.keysym_to_unicode(keysym);
    return code ? String.fromCodePoint(code).toLowerCase() : '';
}

/**
 * Whether a key press is one of the shortcuts stored in a settings key.
 *
 * @param {Gio.Settings} settings - the extension settings
 * @param {string} key - settings key holding the accelerators
 * @param {Clutter.Event} event - the key press
 * @returns {boolean}
 */
export function isShortcut(settings, key, event) {
    const char = keyChar(event.get_key_symbol());
    const state = event.get_state();
    return !!char && settings.get_strv(key).some(accel => {
        const a = parseAccelerator(accel);
        return a && keyChar(a.keysym) === char && a.masks.every(mask => state & mask);
    });
}

/**
 * The distinct, lower-case, printable characters of a string, in order.
 *
 * @param {string} chars - characters as configured
 * @returns {string[]}
 */
export function alphabetOf(chars) {
    return [...new Set([...chars.toLowerCase()].filter(c => c.trim()))];
}

/**
 * Prefix-free hint strings for n targets. Single characters as long as there
 * are enough; otherwise the last single characters are expanded into pairs.
 *
 * @param {number} n - number of hints
 * @param {string} chars - characters to use, in order
 * @returns {string[]}
 */
export function makeHints(n, chars) {
    const alphabet = alphabetOf(chars);
    if (n <= 0 || alphabet.length < 2)
        return [];
    const hints = [''];
    let offset = 0;
    while (hints.length - offset < n || hints.length === 1) {
        const prefix = hints[offset++];
        for (const c of alphabet)
            hints.push(prefix + c);
    }
    return hints.slice(offset, offset + n);
}
