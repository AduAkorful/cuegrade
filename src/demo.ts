/**
 * The hosted demo. Set NEXT_PUBLIC_CUEGRADE_DEMO=1 when building the public site.
 * It only changes wording: the page says it's the online demo. The AI and OBS work as they do at home.
 */
export const DEMO = process.env.NEXT_PUBLIC_CUEGRADE_DEMO === "1";
/** Where the online demo lives. Its old address forwards here. */
export const SITE = "https://getcuegrade.vercel.app";
export const REPO = "https://github.com/AduAkorful/cuegrade";
export const RUN_LOCALLY = `${REPO}#quick-start`;
