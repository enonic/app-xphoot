// Cache rules for responses from this app's controllers and APIs.
//
// Static files are served by lib-asset under a URL that changes with every build, cached for a
// year. Everything else must be revalidated, so a reload always gets pages that point at the current
// files, and data that is current.

/** For pages and data: the browser may keep a copy, but must check with the server before using it. */
export const NO_CACHE = {'Cache-Control': 'private, no-cache'};

/** For pages: as NO_CACHE, and their text depends on the browser's languages. */
export const PAGE = {...NO_CACHE, Vary: 'Accept-Language'};

/** An error response: never stored, so a fixed request works on the next try. */
export const error = (status: number) => ({
    status,
    headers: {'Cache-Control': 'no-store'}
});
