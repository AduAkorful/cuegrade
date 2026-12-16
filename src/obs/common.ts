export const DESKTOP_KINDS = /output_capture|pulse_output|sck_audio|application_audio|process_output/;
export const MEDIA_KINDS = /^ffmpeg_source|^vlc_source/;
export const sourceId = (uuid: string) => `src_${uuid.replace(/-/g, "").slice(0, 8)}`;
