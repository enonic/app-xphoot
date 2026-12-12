import {songSelector} from '/lib/xphoot/song-selector';
import {deezer} from '/lib/xphoot/deezer';

/** Song selector for questions: songs from Deezer. */
export const get = songSelector(deezer);
