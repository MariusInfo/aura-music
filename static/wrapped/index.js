// @ts-check
/**
 * Tactile Modern Procedural Wrapped — Public Module Entrypoint (`static/wrapped/index.js`)
 * Exposes `window.AuraDynamicWrapped` for Aura Music's UI and re-exports engine APIs.
 */

import { TactileWrappedPlayer } from "./wrappedApp.js";
import { buildWrappedData } from "./engine/spotifyAnalytics.js";
import { generateWrappedRun, createFreshSeed } from "./engine/runGenerator.js";
import { VISUAL_PRESETS } from "./themes/visualPresets.js";
import { NARRATOR_PERSONAS } from "./narrators/personas.js";

const player = new TactileWrappedPlayer();

if (typeof window !== "undefined") {
  (/** @type {any} */ (window)).AuraDynamicWrapped = {
    open(/** @type {any} */ opts = {}) {
      return player.open(opts);
    },
    remix(/** @type {any} */ opts = {}) {
      return player.remixVibe(opts);
    },
    close() {
      return player.close();
    },
    getPlayer() {
      return player;
    },
    presets: VISUAL_PRESETS,
    narrators: NARRATOR_PERSONAS,
    buildWrappedData,
    generateWrappedRun,
    createFreshSeed,
  };
}

export {
  TactileWrappedPlayer,
  buildWrappedData,
  generateWrappedRun,
  createFreshSeed,
  VISUAL_PRESETS,
  NARRATOR_PERSONAS,
};
