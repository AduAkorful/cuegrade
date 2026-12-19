/**
 * The hosted demo. Set NEXT_PUBLIC_CUEGRADE_DEMO=1 when building the public site, never on a copy run at home.
 * It turns the AI off on the server, whatever keys are present, so nobody can spend a key through a public link,
 * and it points "Connect OBS" at running Cuegrade on your own computer instead.
 * Left unset, which is how the repository runs, nothing changes.
 */
export const DEMO = process.env.NEXT_PUBLIC_CUEGRADE_DEMO === "1";
export const REPO = "https://github.com/AduAkorful/cuegrade";
export const RUN_LOCALLY = `${REPO}#quick-start`;
