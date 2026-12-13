// Registers the service worker of the installable app. The page says where it is (data-sw-url) and
// which pages it covers (data-sw-scope), since both depend on where the site is mounted.

// The parts of the Trusted Types API used here, which TypeScript's DOM library does not have (yet)
interface TrustedScriptURL {
    readonly __brand: 'TrustedScriptURL';
}
interface TrustedTypePolicy {
    createScriptURL(input: string): TrustedScriptURL;
}
interface TrustedTypePolicyFactory {
    createPolicy(name: string, rules: {createScriptURL?: (input: string) => string}): TrustedTypePolicy;
}
declare global {
    var trustedTypes: TrustedTypePolicyFactory | undefined; // missing where the browser has no Trusted Types
}

const {swUrl, swScope} = document.body.dataset;

// The pages enforce Trusted Types (lib/xphoot/csp.js): the worker's URL is the one script URL set
// from a string, and this policy lets only that one through.
const policy = globalThis.trustedTypes?.createPolicy('xphoot', {
    createScriptURL: (url) => {
        if (url !== swUrl) {
            throw new TypeError(`Not the service worker: ${url}`);
        }
        return url;
    }
});

if (swUrl && 'serviceWorker' in navigator) {
    navigator.serviceWorker
        // a trusted URL goes where the browser takes a URL string
        .register(policy ? policy.createScriptURL(swUrl) as unknown as string : swUrl, {scope: swScope, updateViaCache: 'none'})
        .catch((error) => console.warn('Service worker not registered:', error));
}

// The installed app is opened with a link, e.g. by scanning the QR code, while it is open already: the
// browser brings the open window to the front (launch_handler in the manifest) and hands the link over
// here. The page may keep what it shows (an 'applaunch' event it cancels: a big screen stays on its game,
// a phone in the game the link is for stays in it); else the window goes to the link.
interface LaunchParams {
    readonly targetURL?: string;
}
declare global {
    var launchQueue: {setConsumer(consumer: (params: LaunchParams) => void): void} | undefined; // Chrome and Edge only
}

globalThis.launchQueue?.setConsumer(({targetURL}) => {
    if (!targetURL || targetURL === location.href) {
        return; // the launch that opened this page
    }
    const url = new URL(targetURL);
    if (url.origin === location.origin && dispatchEvent(new CustomEvent('applaunch', {detail: url, cancelable: true}))) {
        location.assign(url);
    }
});

// A module, as the pages load it: its names stay its own (and it is strict without a "use strict")
export {};
