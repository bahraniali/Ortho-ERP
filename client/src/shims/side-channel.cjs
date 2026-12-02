/**
 * A stand-in for the `side-channel` package, which qs (Inertia's query strings) requires; vite.config.ts aliases
 * the package to this file.
 *
 * Why: the real package reaches object-inspect, get-intrinsic and about fifteen tiny packages for old engines,
 * about 7 KB of the first page's vendor file (frontend review, 2026-11-15). Every browser this app supports has
 * WeakMap and Map, which is all qs needs.
 * Rules: the same API as qs uses it (get, set, has, delete, assert); object keys are held weakly, as the real
 * package does, because qs keeps some channels for the page's lifetime.
 * Never: hold an object key strongly, or grow beyond what qs calls.
 */
'use strict';

module.exports = function getSideChannel() {
    var objects = new WeakMap();
    var others = new Map();
    var store = function (key) {
        return (typeof key === 'object' && key !== null) || typeof key === 'function' ? objects : others;
    };
    return {
        assert: function (key) {
            if (!store(key).has(key)) throw new TypeError('Side channel does not contain ' + String(key));
        },
        delete: function (key) { return store(key).delete(key); },
        get: function (key) { return store(key).get(key); },
        has: function (key) { return store(key).has(key); },
        set: function (key, value) { store(key).set(key, value); },
    };
};
