import { describe, expect, it } from 'vitest';
import { ValidationError } from '../src/lib/errors.js';
import { cleanSvg } from '../src/lib/svg.js';

/** The chart picture's cleaner (decisions/0322): only drawing markup survives. Pure. */
describe('svg cleaner', () => {
    it('keeps drawing elements, attributes, data-tooth and inner url(#id) references', () => {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><svg data-tooth="16" data-view="side"><path d="M0 0" style="fill:url(#g)"/></svg><text x="1">16 &amp; ۱۶</text></svg>';
        expect(cleanSvg(svg)).toBe(svg);
    });

    it('drops scripts, handlers, links, foreign content, styles, comments and outside references', () => {
        const dirty = '<?xml version="1.0"?><!-- c --><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><style>*{}</style>'
            + '<a href="javascript:x()"><path d="M1"/></a><foreignObject><div>x</div></foreignObject>'
            + '<image href="https://x.example/a.png"/><use href="#a"/><rect onload="x()" fill="url(https://x.example/f)" width="2"/>'
            + '<g style="background:url(data:x)" data-x="a&quot;b"><circle r="1"/></g></svg>';
        expect(cleanSvg(dirty)).toBe('<svg xmlns="http://www.w3.org/2000/svg"><rect width="2"/><g><circle r="1"/></g></svg>');
    });

    it('escapes text again and refuses what is not an SVG or too large', () => {
        expect(cleanSvg('<svg><text>&lt;b&gt; <i>x</i></text></svg>')).toBe('<svg><text>&lt;b&gt; </text></svg>');
        expect(() => cleanSvg('<div>x</div>')).toThrow(ValidationError);
        expect(() => cleanSvg('<svg>' + 'x'.repeat(2_100_000) + '</svg>')).toThrow(ValidationError);
    });
});
