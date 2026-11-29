import assert from 'node:assert/strict'
import test from 'node:test'

import { sortSources } from '../dist/core/source/sort.js'

const sources = [
  { bookSourceName: 'beta', bookSourceUrl: 'https://b.example/2', bookSourceGroup: 'B', bookSourceType: 2, enabled: true, enabledExplore: false, lastUpdateTime: 10 },
  { bookSourceName: 'alpha', bookSourceUrl: 'https://a.example/1', bookSourceGroup: 'A', bookSourceType: 0, enabled: false, enabledExplore: true, exploreUrl: 'https://a.example/explore', lastUpdateTime: 30 },
  { bookSourceName: 'gamma', bookSourceUrl: 'https://c.example/3', bookSourceGroup: 'A', bookSourceType: 1, enabled: true, enabledExplore: true, exploreUrl: 'https://c.example/explore', lastUpdateTime: 20 },
]

test('7 种书源排序都按预期', () => {
  assert.deepEqual(sortSources(sources, 'name').map((s) => s.bookSourceName), ['alpha', 'beta', 'gamma'])
  assert.deepEqual(sortSources(sources, 'url').map((s) => s.bookSourceName), ['alpha', 'beta', 'gamma'])
  assert.deepEqual(sortSources(sources, 'updated').map((s) => s.bookSourceName), ['alpha', 'gamma', 'beta'])
  assert.deepEqual(sortSources(sources, 'enabled').map((s) => s.bookSourceName), ['beta', 'gamma', 'alpha'])
  assert.deepEqual(sortSources(sources, 'group').map((s) => s.bookSourceName), ['alpha', 'gamma', 'beta'])
  assert.deepEqual(sortSources(sources, 'type').map((s) => s.bookSourceName), ['alpha', 'gamma', 'beta'])
  assert.deepEqual(sortSources(sources, 'explore').map((s) => s.bookSourceName), ['alpha', 'gamma', 'beta'])
})
