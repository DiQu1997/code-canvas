// The rules of the scene tools, for Node: what a scene's state is after every step. There is one copy of them, sceneCore in
// template/zoom.html between two markers; this takes that text out of the template and runs it, without a browser.
// Usage: node scene_core.mjs <scene.json>     (a bare scene, as in scenes/) → the states as JSON: states[0] after the setup, then one per step
import { readFileSync, realpathSync } from 'fs';
import { fileURLToPath } from 'url';

const TEMPLATE = fileURLToPath(new URL('template/zoom.html', import.meta.url));

export function coreText() {
  const parts = readFileSync(TEMPLATE, 'utf8').split(/\/\*SCENE_CORE_(?:BEGIN|END)\*\//);
  if (parts.length !== 3) throw new Error(`${TEMPLATE}: expected SCENE_CORE_BEGIN and SCENE_CORE_END once each`);
  return parts[1];
}
export const loadCore = () => new Function(`'use strict';${coreText()}return sceneCore`)();
const sceneCore = loadCore();
export const replay = scene => sceneCore(scene).replay();

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.stdout.write(JSON.stringify(replay(JSON.parse(readFileSync(process.argv[2], 'utf8')))));
