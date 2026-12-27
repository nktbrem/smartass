import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Duplex } from 'node:stream'
import WebSocket from 'ws'
import { room } from './server.mjs'
import { fresh, apply, pack } from './game.mjs'
const flush = () => new Promise((resolve) => setImmediate(resolve))

// Two connected streams replace TCP only. ws still encodes, masks and parses frames.
function client(attach, role, token) {
  function endpoint(peer) {
    return new Duplex({
      read() {},
      write(data, enc, done) {
        peer().push(Buffer.from(data))
        done()
      },
    })
  }
  const a = endpoint(() => b),
    b = endpoint(() => a)
  const server = new WebSocket(null, undefined, {})
  const ws = new WebSocket(null, undefined, {})
  ws._isServer = false
  server.setSocket(a, Buffer.alloc(0), { maxPayload: 4096 })
  ws.setSocket(b, Buffer.alloc(0), { maxPayload: 100000 })
  ws.on('message', (data) => {
    const msg = JSON.parse(data)
    if (msg.error) ws.errorMessage = msg.error
    else ws.state = msg
  })
  ws.act = (action, extra = {}) =>
    ws.send(JSON.stringify({ action, revision: ws.state?.revision, ...extra }))
  ws.tap = () => ws.act('buzz', { window: ws.state.window })
  ws.drop = () => server.terminate()
  attach(server, role, token)
  return ws
}

test('10 players, TV, host, simultaneous presses, stale frames, undo, resume, 30 questions', async () => {
  let saved
  const attach = room(fresh(), (s) => (saved = JSON.stringify(s)))
  const host = client(attach, 'host'),
    tv = client(attach, 'tv')
  const players = Array.from({ length: 10 }, () => client(attach, 'play'))
  await flush()
  players.forEach((p, i) => p.act('join', { name: 'Игрок ' + i }))
  await flush()
  const act = async (...args) => {
    host.act(...args)
    await flush()
  }
  assert.equal(host.state.players.length, 10)
  await act('start')
  const ids = host.state.board.flatMap((c) => c.items.map((x) => x.id))
  assert.equal(ids.length, 30)
  const first = players[0]
  for (const [index, id] of ids.entries()) {
    await act('pick', { id })
    assert.equal(tv.state.phase, 'reading')
    assert.ok(host.state.q.answer)
    for (const c of [tv, ...players]) {
      assert.ok(!('answer' in c.state.q))
      assert.ok(!('token' in c.state.players[0]))
    }
    if (!index) {
      tv.act('reveal', { revision: host.state.revision })
      first.tap()
      await flush()
      assert.equal(tv.state.phase, 'reading')
    }
    await act('open')
    const old = first.state.window
    players.forEach((p) => {
      p.tap()
      p.tap()
    })
    await flush()
    assert.equal(tv.state.speaker, first.state.players[0].id)
    if (!index) {
      await act('no')
      assert.equal(tv.state.players[0].score, -100)
      await act('undo')
      assert.equal(tv.state.phase, 'answering')
      assert.equal(tv.state.players[0].score, 0)
      await act('no')
      await act('open')
      first.tap()
      players[1].act('buzz', { window: old })
      await flush()
      assert.equal(tv.state.phase, 'open')
      players[1].tap()
      await flush()
      assert.equal(tv.state.speaker, tv.state.players[1].id)
      const token = players[1].state.token
      players[1].drop()
      await flush()
      assert.equal(tv.state.players[1].online, false)
      players[1] = client(attach, 'play', token)
      await flush()
      assert.equal(players[1].state.players.find((p) => p.me).id, tv.state.speaker)
    }
    await act(index === 1 ? 'reveal' : 'yes')
    assert.ok(tv.state.q.answer)
    await act('next')
    await act('pick', { id })
    assert.equal(tv.state.used.length, index + 1)
  }
  assert.equal(tv.state.phase, 'final')
  assert.equal(tv.state.players[0].score, 8600)
  const restart = room(JSON.parse(saved))
  const resumed = client(restart, 'play', first.state.token)
  await flush()
  assert.equal(resumed.state.players.find((p) => p.me).score, 8600)
  await act('reset')
  assert.equal(tv.state.phase, 'lobby')
  assert.ok(tv.state.players.every((p) => p.score === 0))
})

test('lobby rules, host edits, early finish, tied scores', () => {
  const s = fresh()
  const act = (action, data = {}, role = 'host', token) =>
    apply(s, { action, revision: s.revision, ...data }, role, token, () => true)
  assert.ok(act('join', { name: 'А' }, 'play', 'a'))
  assert.ok(!act('start'))
  assert.ok(!act('join', { name: 'А' }, 'play', 'b'))
  assert.ok(act('join', { name: 'Б' }, 'play', 'b'))
  const id = s.players[1].id
  for (const action of ['start', 'turn', 'rename', 'adjust', 'undo', 'finish'])
    assert.ok(act(action, { id, name: 'В', delta: 50 }))
  assert.equal(s.players[1].score, 0)
  assert.equal(s.players[1].name, 'В')
  assert.equal(s.turn, id)
  assert.ok(act('kick', { id }))
  assert.equal(s.players.length, 1)
  assert.equal(pack.rounds.length, 1)
})
