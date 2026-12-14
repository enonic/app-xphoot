import type {Content, Request, Response} from '@enonic-types/core';
import {get as getContent} from '/lib/xp/content';
import {attachmentUrl, imageUrl, type ImageUrlParams} from '/lib/xp/portal';
import {error, NO_CACHE} from '/lib/xphoot/http';

// Image heights come in steps, so screens of about the same size share the scaled images
const HEIGHT_STEP = 200;
const MAX_HEIGHT = 4000;

/**
 * URL of a question's image (imageId) or audio file (audioId).
 * For an image, height is the height in device pixels it is shown at: the image is scaled to that,
 * rounded up to a step, but never above its own size. Without a height the image comes as it is.
 */
export const GET = (req: Request): Response => {
    const {imageId, audioId, height} = req.params;
    const id = imageId || audioId;
    const content = id && String(id).length <= 100 ? getContent({key: String(id)}) : null;
    // only the kind of media asked for: the API is open to everyone. An image may be an SVG (media:vector),
    // which Content Studio's image selector offers too.
    const types = imageId ? ['media:image', 'media:vector'] : ['media:audio'];
    if (!content || !types.includes(content.type)) {
        return error(imageId || audioId ? 404 : 400);
    }
    const url = imageId
        // a vector image is served as it is stored, at the full scale only
        ? imageUrl({id: content._id, scale: content.type === 'media:vector' ? 'full' : imageScale(content, height)})
        : attachmentUrl({id: content._id});

    return {
        contentType: 'application/json',
        headers: NO_CACHE,
        // an image's size, when known, for its shape before it has loaded
        body: {url, ...(imageId ? imageSize(content) : {})}
    };
};

const imageScale = (image: Content, height: string | string[] | undefined): ImageUrlParams['scale'] => {
    const requested = parseInt(String(height), 10);
    if (!(requested > 0)) {
        return 'full';
    }
    const stepped = Math.min(Math.ceil(requested / HEIGHT_STEP) * HEIGHT_STEP, MAX_HEIGHT);
    const original = originalSize(image);
    return original && stepped >= original ? 'full' : `height(${stepped})`;
};

/** The uploaded image's width and height in pixels, or nothing when unknown. */
const imageSize = (image: Content): {width?: number; height?: number} => {
    const info = image.x?.media?.imageInfo;
    const width = Number(info?.imageWidth) || 0;
    const height = Number(info?.imageHeight) || 0;
    return width > 0 && height > 0 ? {width, height} : {};
};

/**
 * The longer side of the uploaded image, as an upper bound of its height: the image may be rotated
 * by its orientation. Null when unknown.
 */
const originalSize = (image: Content) => {
    const info = image.x?.media?.imageInfo;
    const size = Math.max(Number(info?.imageHeight) || 0, Number(info?.imageWidth) || 0);
    return size || null;
};
