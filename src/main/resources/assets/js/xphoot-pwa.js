// Registers the service worker of the installable app. The page says where it is (data-sw-url) and
// which pages it covers (data-sw-scope), since both depend on where the site is mounted.

const {swUrl, swScope} = document.body.dataset;

if (swUrl && 'serviceWorker' in navigator) {
    navigator.serviceWorker
        .register(swUrl, {scope: swScope, updateViaCache: 'none'})
        .catch((error) => console.warn('Service worker not registered:', error));
}
