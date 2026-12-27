import { randomUUID as uid } from 'node:crypto'
import { readFileSync } from 'node:fs'

export const pack = JSON.parse(readFileSync('questions.json', 'utf8'))
const round = pack.rounds[0]
const questions = new Map()
const board = round.categories.map(({ title, questions: list }) => ({
  title,
  items: list.map((q) => {
    if (
      questions.has(q.id) ||
      !q.id ||
      !q.question ||
      !q.answer ||
      !Number.isSafeInteger(q.value) ||
      q.value <= 0
    )
      throw Error('Проверьте вопрос ' + q.id)
    questions.set(q.id, { ...q, category: title })
    return { id: q.id, value: q.value }
  }),
}))

export function fresh(players = []) {
  return {
    phase: 'lobby',
    players: players.map((p) => ({ ...p, score: 0 })),
    used: [],
    failed: [],
    turn: null,
    current: null,
    speaker: null,
    undo: null,
    window: null,
    revision: uid(),
  }
}
function validName(s, name) {
  return (
    typeof name === 'string' &&
    name.trim() &&
    name.length <= 18 &&
    !s.players.some((p) => p.name.toLowerCase() === name.trim().toLowerCase())
  )
}

// Each command runs synchronously. A fresh random window is issued even on a retry
// of the same question. A queued tap can never reserve the next attempt.
export function apply(s, m, role, token, online) {
  const me = s.players.find((p) => p.token === token)
  const p = s.players.find((p) => p.id === m.id)
  const q = questions.get(s.current)
  const phase = s.phase
  if (role === 'play') {
    if (
      m.action === 'join' &&
      !me &&
      phase === 'lobby' &&
      s.players.length < 10 &&
      validName(s, m.name)
    ) {
      s.players.push({ name: m.name.trim(), score: 0, id: uid(), token })
    } else if (
      m.action === 'buzz' &&
      me &&
      phase === 'open' &&
      m.window === s.window &&
      !s.failed.includes(me.id)
    ) {
      s.speaker = me.id
      s.phase = 'answering'
      s.window = null
    } else return false
  } else {
    if (role !== 'host' || m.revision !== s.revision) return false
    const active = s.players.filter(online)
    function score(player, delta, verdict) {
      // Restore the answering state only while still on this question.
      s.undo = { id: player.id, score: player.score, question: verdict ? s.current : null, turn: s.turn }
      player.score += delta
    }
    switch (m.action) {
      case 'start':
        if (phase !== 'lobby' || active.length < 2) return false
        s.phase = 'board'
        s.turn = active.find((x) => x.id === s.turn)?.id ?? active[0].id
        break
      case 'pick':
        if (phase !== 'board' || !questions.has(m.id) || s.used.includes(m.id)) return false
        s.current = m.id
        s.phase = 'reading'
        break
      case 'open':
        if (phase !== 'reading' || !active.some((x) => !s.failed.includes(x.id))) return false
        s.phase = 'open'
        s.window = uid()
        break
      case 'yes':
      case 'no': {
        if (phase !== 'answering') return false
        const correct = m.action === 'yes'
        score(
          s.players.find((x) => x.id === s.speaker),
          correct ? q.value : -q.value,
          true
        )
        if (correct) s.turn = s.speaker
        else s.failed.push(s.speaker)
        s.speaker = null
        s.phase = correct ? 'reveal' : 'reading'
        break
      }
      case 'reveal':
        if (!q || phase === 'reveal') return false
        s.phase = 'reveal'
        s.speaker = s.window = null
        break
      case 'next':
        if (phase !== 'reveal') return false
        s.used.push(s.current)
        s.current = null
        s.failed = []
        s.phase = s.used.length === questions.size ? 'final' : 'board'
        break
      case 'finish':
        if (['final', 'lobby'].includes(phase)) return false
        s.current = s.speaker = s.window = null
        s.phase = 'final'
        break
      case 'reset':
        Object.assign(s, fresh(s.players))
        break
      case 'adjust':
        if (!p || !Number.isSafeInteger(m.delta) || !m.delta || Math.abs(p.score + m.delta) > 999999)
          return false
        score(p, m.delta, false)
        break
      case 'undo': {
        const u = s.undo
        if (!u) return false
        s.players.find((x) => x.id === u.id).score = u.score
        if (u.question && u.question === s.current) {
          s.failed = s.failed.filter((id) => id !== u.id)
          s.phase = 'answering'
          s.window = null
          s.speaker = u.id
          s.turn = u.turn
        }
        s.undo = null
        break
      }
      case 'turn':
        if (!p) return false
        s.turn = p.id
        break
      case 'rename':
        if (!p || !validName(s, m.name)) return false
        p.name = m.name.trim()
        break
      case 'kick':
        if (!p) return false
        s.players = s.players.filter((x) => x !== p)
        if (s.turn === p.id) s.turn = s.players.find(online)?.id ?? null
        if (s.speaker === p.id) {
          s.phase = 'reading'
          s.speaker = null
        }
        if (s.undo?.id === p.id) s.undo = null
        if (s.undo?.turn === p.id) s.undo.turn = s.turn
        break
      default:
        return false
    }
  }
  s.revision = uid()
  return true
}

// Whitelist public fields. Never serialize the pack, session tokens or undo history.
export function view(s, role, token, online) {
  const q = questions.get(s.current)
  const host = role === 'host'
  return {
    title: pack.title,
    round: round.title,
    board,
    phase: s.phase,
    turn: s.turn,
    used: s.used,
    players: s.players.map(({ id, name, score, token: t }) => ({
      id,
      name,
      score,
      online: online({ token: t }),
      me: t === token,
    })),
    speaker: s.speaker,
    failed: s.failed,
    window: s.window,
    revision: host ? s.revision : undefined,
    undo: host && !!s.undo,
    q:
      q &&
      (host || s.phase === 'reveal'
        ? q
        : { category: q.category, value: q.value, question: q.question }),
  }
}
