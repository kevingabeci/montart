import assert from 'node:assert/strict'
import test from 'node:test'
import { ShapeKeys } from '../src/ui/shapeEditor.js'

test('an outline is drawn on the picture and follows', () => {
  const k = new ShapeKeys([[0, [[0, 0], [100, 0], [100, 100], [0, 100]]]])
  k.set(k.at(0).map((p) => ({ x: p.x + 50, y: p.y })), 2, 0.01)
  assert.equal(k.at(1)[0].x, 25)
  k.add({ x: 75, y: -10 }, 1)
  assert.deepEqual(k.keys.map((x) => x.points.length), [5, 5]); assert.deepEqual(k.at(1)[1], { x: 75, y: -10 }); assert.deepEqual(k.at(0)[1], { x: 50, y: -10 })
  k.remove(1); assert.equal(k.at(1).length, 4)
  assert.ok(new ShapeKeys(k.json).equals(k))
  assert.equal(new ShapeKeys([[0, [[0, 0], [10, 0], [10, 10]]]]).at(0).length, 3)
})
test('an outline begins from nothing, and is never less than three points', () => {
  const k = new ShapeKeys(null)
  assert.deepEqual(k.at(1), []); assert.equal(ShapeKeys.path([]), '')
  for (const p of [[0, 0], [10, 0], [10, 10]]) k.add({ x: p[0], y: p[1] }, 0)
  assert.deepEqual(k.json, [[0, [[0, 0], [10, 0], [10, 10]]]])
  k.remove(0); assert.equal(k.at(0).length, 3)
  assert.match(ShapeKeys.path(k.at(0)), /^M0 0C.*Z$/)
})
test('a moment within half a frame is the same moment, and a copy is its own', () => {
  const k = new ShapeKeys([[1, [[0, 0], [1, 0], [1, 1]]]]), c = k.copy()
  c.set([{ x: 5, y: 5 }], 1.01, 0.016); assert.equal(c.keys.length, 1); c.set([{ x: 5, y: 5 }], 0.5, 0.016); assert.deepEqual(c.keys.map((x) => x.t), [0.5, 1])
  assert.equal(k.keys.length, 1); assert.equal(k.keys[0].points.length, 3)
})
test('what is not an outline is left out', () => { assert.deepEqual(new ShapeKeys([[0], 'x', [0, [[1], [2, 3], ['a', 1]]]]).json, [[0, [[2, 3]]]]) })
