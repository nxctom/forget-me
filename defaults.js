// Default settings, kept apart so pages can import them without the chrome APIs.

export const DEFAULTS = {
  enabled: true,
  keep: [], // remembered sites (eTLD+1)
  wipe: { cookies: true, storage: true, cache: true },
  wipeOn: "both", // "tab": when its tabs close · "browser": at the next browser start · "both"
  closeDelaySec: 2, // after a site's tabs close (leaving a site in the same tab waits at least 30 s)
  forgetOnQuit: false, // browser close also wipes sites in tabs left open, so restored tabs start signed out
};
