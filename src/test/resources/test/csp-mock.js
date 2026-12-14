// XP's request-scoped CSP (portalLib.csp()), as far as the app uses it. Directives are collected as
// XP does: typed methods add sources, override replaces them, reset removes the directive.
// take() gives the header a response would get, and starts the next request.

const SOURCES = {SELF: "'self'", NONE: "'none'", DATA: 'data:', BLOB: 'blob:'};
const TYPED = {
    defaultSrc: 'default-src', scriptSrc: 'script-src', styleSrc: 'style-src', imgSrc: 'img-src', fontSrc: 'font-src',
    connectSrc: 'connect-src', mediaSrc: 'media-src', manifestSrc: 'manifest-src', workerSrc: 'worker-src',
    frameAncestors: 'frame-ancestors', baseUri: 'base-uri', formAction: 'form-action', trustedTypes: 'trusted-types'
};

let directives = new Map();

const add = (name, sources) => {
    const list = directives.get(name) ?? [];
    directives.set(name, [...list, ...sources.filter((s) => !list.includes(s))]);
};

const csp = () => {
    const handle = {
        strict: () => {
            for (const name of ['default-src', 'base-uri', 'frame-ancestors']) {
                add(name, ["'none'"]);
            }
            return handle;
        },
        add: (name, ...sources) => (add(name, sources), handle),
        override: (name, ...sources) => (directives.set(name, sources), handle),
        reset: (...names) => (names.forEach((name) => directives.delete(name)), handle),
        requireTrustedTypesForScript: () => (add('require-trusted-types-for', ["'script'"]), handle),
        directive: (name) => directives.get(name) ?? null
    };
    for (const [method, name] of Object.entries(TYPED)) {
        handle[method] = (...sources) => (add(name, sources), handle);
    }
    return handle;
};

/** The header of the request so far, '' when no policy was set; clears it for the next request. */
const take = () => {
    const header = [...directives].map(([name, sources]) => [name, ...sources].join(' ')).join('; ');
    directives = new Map();
    return header;
};

exports.portal = {csp, CspSource: SOURCES};
exports.take = take;
