// The scene thread with the tests of SceneTests, FootageTests, CheckTests and KitTests inside, as they need a real canvas.
import { SceneWorker } from '../src/scene/sceneWorker.js';
import { CASES } from './sceneCases.js';
import '../src/scene/worker.js';

const handle = SceneWorker.prototype.handle;
SceneWorker.prototype.handle = async function (a, more) {
  if (a.do !== 'case') return handle.call(this, a, more);
  const said = [];
  try { await CASES[a.name]({ ask: this.ask, say: (s) => said.push(String(s)), progress: more.progress }); return { said }; } catch (e) { return { said, wrong: String(e?.stack ?? e).slice(0, 3000) }; }
};
