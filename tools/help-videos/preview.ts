/**
 * Draft renders: `npm run videos:render -- 1.2 --preview` sets HELP_VIDEO_PREVIEW for the recording and the encode.
 * A draft records at one device pixel per CSS pixel and encodes 1280x720 with a fast x264 preset, so a script can be
 * checked quickly; it never touches the manifest. Final renders are 1920x1080 from frames at 1.5 device pixels.
 * Functions, not constants: the render sets the variable after its imports have run.
 */
export const isPreview = () => process.env.HELP_VIDEO_PREVIEW === "1";

/** Size of the encoded video. */
export const outputSize = () => (isPreview() ? { width: 1280, height: 720 } : { width: 1920, height: 1080 });
