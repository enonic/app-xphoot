import {songSelector} from '/lib/xphoot/song-selector';
import {apple} from '/lib/xphoot/apple';

/** Song selector for questions: songs from Apple Music, in the store of the site's music country. */
export const get = songSelector(apple);
