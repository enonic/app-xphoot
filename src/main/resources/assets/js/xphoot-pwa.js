// Registers the service worker of the installable app. The page says where it is (data-sw-url) and
// which pages it covers (data-sw-scope), since both depend on where the site is mounted.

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
        .register(policy ? policy.createScriptURL(swUrl) : swUrl, {scope: swScope, updateViaCache: 'none'})
        .catch((error) => console.warn('Service worker not registered:', error));
}
