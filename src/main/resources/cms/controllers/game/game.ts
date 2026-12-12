import type {Request, Response} from '@enonic-types/core';
import {getContent} from '/lib/xp/portal';
import {render} from '/cms/controllers/remote/remote';

/**
 * A game's page, e.g. its preview in Content Studio: the remote control with this game picked, so it
 * can be tried out right away, also before it is published.
 */
export const get = (req: Request): Response => render(getContent()?._id, req);
