import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import './style.css'

type Player = { name: string; id: string; me: boolean; score: number; online: boolean }
type State = {
  title: string
  round: string
  phase: 'lobby' | 'board' | 'reading' | 'open' | 'answering' | 'reveal' | 'final'
  players: Player[]
  used: string[]
  failed: string[]
  window: string
  revision: string
  undo: boolean
  turn: string
  speaker: string
  join: string
  board: { title: string; items: { id: string; value: number }[] }[]
  q?: {
    category: string
    value: number
    question: string
    answer?: string
    acceptedAnswers: string[]
    explanation: string
  }
}
const role = location.pathname.slice(1) || 'tv'
const host = role === 'host'
const phone = role === 'play'
const key = 'signal-seat'
let socket: WebSocket
function send(action: string, data: object = {}) {
  // Never buffer an input during reconnect.
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ action, ...data }))
}
function Logo() {
  return (
    <svg
      className="logo"
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      strokeWidth="5"
      strokeLinecap="round"
    >
      <path d="M5 21v6m9-14v22M24 5v38m10-30v22m9-14v6" />
    </svg>
  )
}
function Scores({ s }: { s: State }) {
  const final = s.phase === 'final'
  const sorted = [...s.players].sort((a, b) => b.score - a.score)
  return (
    <div className={'scores ' + (final ? 'final' : '')}>
      {(phone || final ? sorted : s.players).map((p) => (
        <div
          key={p.id}
          className={(final ? p.score === sorted[0].score : p.id === s.turn) ? 'chosen' : ''}
        >
          {final && <small>{sorted.findIndex((x) => x.score === p.score) + 1}</small>}
          <i className={p.online ? 'live' : ''} />
          <span>{p.name}</span>
          <b>{p.score}</b>
        </div>
      ))}
    </div>
  )
}

function App() {
  const [s, set] = useState<State>()
  const [connected, status] = useState(false)
  const [error, warn] = useState('')
  useEffect(() => {
    let attempt = 0
    function connect() {
      const token = phone ? localStorage.getItem(key) : ''
      const ws = (socket = new WebSocket(
        'ws://' + location.host + '/' + role + '?token=' + (token || '')
      ))
      ws.onmessage = (e) => {
        if (ws !== socket) return
        const msg = JSON.parse(e.data)
        if (msg.error) {
          warn(msg.error)
          return
        }
        if (msg.token) localStorage.setItem(key, msg.token)
        attempt = 0
        set(msg)
        status(true)
      }
      ws.onclose = () => {
        if (ws !== socket) return
        status(false)
        setTimeout(() => {
          if (socket === ws) connect()
        }, Math.min(3000, 400 * ++attempt))
      }
    }
    connect()
    // Safari can suspend the socket in the background without closing it immediately.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        status(false)
        socket.close()
        connect()
      }
    })
  }, [])
  useEffect(() => {
    const t = setTimeout(() => warn(''), 4000)
    return () => clearTimeout(t)
  }, [error])
  const cmd = (action: string, data: object = {}) => send(action, { revision: s?.revision, ...data })
  const phase = s?.phase
  const actions =
    phase === 'reading'
      ? { ' ': 'open' }
      : phase === 'answering'
      ? { y: 'yes', n: 'no' }
      : phase === 'reveal'
      ? { ' ': 'next' }
      : {}
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (!host || !connected || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return
      const action = (
        {
          KeyY: actions.y,
          KeyN: actions.n,
          Space: actions[' '],
          KeyR: s?.q && phase !== 'reveal' ? 'reveal' : null,
          KeyZ: s?.undo ? 'undo' : null,
        } as Record<string, string | undefined | null>
      )[e.code]
      if (action) {
        e.preventDefault()
        cmd(action)
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  })
  if (!s)
    return (
      <main className="center">
        <Logo />
        {host ? 'Откройте панель на Mac через 127.0.0.1 · Подключение…' : 'Подключение…'}
      </main>
    )
  const { players, q, board } = s
  const me = players.find((p) => p.me)
  const speaker = players.find((p) => p.id === s.speaker)
  const turn = players.find((p) => p.id === s.turn)
  const active = players.filter((p) => p.online)
  const total = board.flatMap((c) => c.items).length
  const final = phase === 'final'
  const lobby = phase === 'lobby'
  const revealed = phase === 'reveal'
  const failed = me && s.failed.includes(me.id)
  const ready = connected && phase === 'open' && !failed
  function buzz() {
    if (!ready) return
    send('buzz', { window: s?.window })
    navigator.vibrate?.(25)
  }
  const alert = error && <aside onClick={() => warn('')}>{error}</aside>
  if (phone)
    return (
      <main className="phone">
        {alert}
        {!me ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              send('join', { name: new FormData(e.currentTarget).get('name') })
            }}
          >
            <Logo />
            <h1>{s.title}</h1>
            {!connected ? (
              'Переподключение…'
            ) : !lobby ? (
              'Игра уже идёт. Дождись новой партии.'
            ) : players.length === 10 ? (
              'Все места заняты'
            ) : (
              <>
                <label>
                  Имя или команда
                  <input
                    name="name"
                    required
                    maxLength={18}
                    placeholder="Как тебя зовут?"
                    autoComplete="off"
                  />
                </label>
                <button className="primary">Присоединиться →</button>
              </>
            )}
          </form>
        ) : (
          <>
            <header>
              <Logo />
              <strong>{me.name}</strong>
              <b>{me.score}</b>
            </header>
            <h3>
              {q
                ? q.category + ' · ' + q.value
                : final
                ? 'Итоги игры'
                : turn
                ? 'Выбирает ' + turn.name
                : s.title}
            </h3>
            {!final && (
              <button
                className={'buzz ' + (speaker?.me ? 'mine' : '')}
                disabled={!ready}
                onPointerDown={buzz}
                onClick={(e) => {
                  if (!e.detail) buzz()
                }}
              >
                <Logo />
                {!connected
                  ? 'Переподключение…'
                  : lobby
                  ? 'Ждём начала'
                  : phase === 'board'
                  ? 'Выбираем вопрос'
                  : revealed
                  ? 'Ответ раскрыт'
                  : failed
                  ? 'Не в этот раз'
                  : speaker
                  ? speaker.me
                    ? 'Ты отвечаешь!'
                    : 'Отвечает ' + speaker.name
                  : ready
                  ? 'ОТВЕТИТЬ!'
                  : 'Приготовься!'}
              </button>
            )}
            <h4>{final ? 'Результаты' : 'Общий счёт'}</h4>
            <Scores s={s} />
          </>
        )}
      </main>
    )
  const edit = (p: Player) => (
    <div className="player" key={p.id}>
      <i className={p.online ? 'live' : ''} title={p.online ? 'В сети' : 'Отключён'} />
      <button
        className="name"
        title="Переименовать"
        onClick={() => {
          const name = prompt('Имя или команда', p.name)
          if (name && name !== p.name) cmd('rename', { id: p.id, name })
        }}
      >
        {p.name} ✎
      </button>
      <button
        title="Изменить счёт"
        onClick={() => {
          const value = prompt('Новый счёт для ' + p.name, String(p.score))
          if (value?.trim() && Number(value) !== p.score)
            cmd('adjust', { id: p.id, delta: Number(value) - p.score })
        }}
      >
        {p.score} ±
      </button>
      <button className={p.id === s.turn ? 'primary' : ''} onClick={() => cmd('turn', { id: p.id })}>
        Ход
      </button>
      <button
        title="Удалить"
        onClick={() => confirm('Удалить игрока ' + p.name + ' и его очки?') && cmd('kick', { id: p.id })}
      >
        ×
      </button>
    </div>
  )
  const canOpen = active.some((p) => !s.failed.includes(p.id))
  return (
    <main className={host ? 'host' : 'tv'}>
      {alert}
      {!connected && <aside>Переподключение…</aside>}
      <header>
        <Logo />
        <strong>{s.title}</strong>
        {host && (
          <a href="/tv" target="_blank" rel="noreferrer">
            Экран ТВ ↗
          </a>
        )}
        <div className="meta">
          {lobby ? 'Лобби' : final ? 'Итоги' : s.round} <em />{' '}
          {lobby ? active.length + ' / 10' : s.used.length + ' / ' + total}
        </div>
      </header>
      <div className="layout">
        <section>
          {lobby ? (
            <div className="lobby">
              <div className="invite">
                <img src="/qr.svg" alt="QR для входа" />
                <b>{s.join.replace('http://', '')}</b>
              </div>
              <div>
                <h4>Подключение по Wi-Fi</h4>
                <h1>
                  Вступай
                  <br />в игру<span>!</span>
                </h1>
                <p>
                  Открой камеру телефона
                  <br />и наведи её на QR-код
                </p>
                {host && (
                  <button className="primary" disabled={active.length < 2} onClick={() => cmd('start')}>
                    {active.length < 2 ? 'Нужно минимум 2 игрока' : 'Начать игру →'}
                  </button>
                )}
              </div>
            </div>
          ) : final ? (
            <div className="results">
              <h4>Игра окончена</h4>
              <h1>
                {players
                  .filter((p) => p.score === Math.max(...players.map((x) => x.score)))
                  .map((p) => p.name)
                  .join(' · ') || 'Нет игроков'}
              </h1>
              <Scores s={s} />
            </div>
          ) : q ? (
            <article key={q.question}>
              <h4>
                {q.category}　/　{q.value}
              </h4>
              <h2>{q.question}</h2>
              {q.answer && (
                <div className="answer">
                  <small>{revealed ? 'Правильный ответ' : 'Только ведущему'}</small>
                  <br />
                  {q.answer}
                  {host && !!q.acceptedAnswers?.length && (
                    <p>Также принимается — {q.acceptedAnswers.join(', ')}</p>
                  )}
                  {q.explanation && <p>{q.explanation}</p>}
                </div>
              )}
              {!revealed && (
                <h3 className={speaker || phase === 'open' ? 'accent' : ''}>
                  {speaker
                    ? 'Отвечает ' + speaker.name
                    : phase === 'open'
                    ? 'Можно отвечать!'
                    : s.failed.length
                    ? canOpen
                      ? 'Ещё попытка'
                      : 'Нет доступных игроков'
                    : 'Приготовьтесь'}
                </h3>
              )}
              {host && (
                <footer>
                  {phase === 'reading' && (
                    <button disabled={!canOpen} className="primary" onClick={() => cmd('open')}>
                      {s.failed.length ? 'Разрешить снова' : 'Разрешить ответы'} <kbd>Пробел</kbd>
                    </button>
                  )}
                  {speaker && (
                    <>
                      <button className="primary" onClick={() => cmd('yes')}>
                        Верно +{q.value} <kbd>Y</kbd>
                      </button>
                      <button className="bad" onClick={() => cmd('no')}>
                        Неверно −{q.value} <kbd>N</kbd>
                      </button>
                    </>
                  )}
                  {revealed ? (
                    <button className="primary" onClick={() => cmd('next')}>
                      {s.used.length + 1 === total ? 'К итогам' : 'К полю'} <kbd>Пробел</kbd>
                    </button>
                  ) : (
                    <button onClick={() => cmd('reveal')}>
                      Раскрыть ответ <kbd>R</kbd>
                    </button>
                  )}
                </footer>
              )}
            </article>
          ) : (
            <>
              <h3>
                Выбирает <span>{turn?.name || 'ведущий'}</span>
              </h3>
              <div className="board" style={{ gridTemplateRows: 'repeat(' + board.length + ',1fr)' }}>
                {board.map((c, i) => (
                  <div className="row" key={i}>
                    <strong>{c.title}</strong>
                    {c.items.map((x) =>
                      s.used.includes(x.id) ? (
                        <div className="used" key={x.id}>
                          ✓
                        </div>
                      ) : (
                        <button
                          key={x.id}
                          tabIndex={host ? 0 : -1}
                          onClick={() => host && cmd('pick', { id: x.id })}
                        >
                          {x.value}
                        </button>
                      )
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
        {host ? (
          <nav>
            <h4>Игроки · {active.length} в сети</h4>
            {players.length ? players.map(edit) : <p>Ждём подключения…</p>}
            <hr />
            <button disabled={!s.undo} onClick={() => cmd('undo')}>
              Отменить оценку <kbd>Z</kbd>
            </button>
            {!final && !lobby && (
              <button onClick={() => confirm('Завершить игру досрочно?') && cmd('finish')}>
                Завершить игру
              </button>
            )}
            <button
              className={final ? 'primary' : ''}
              onClick={() => confirm('Обнулить очки и начать с тем же составом?') && cmd('reset')}
            >
              Новая игра
            </button>
          </nav>
        ) : (
          !final && (players.length ? <Scores s={s} /> : <h3>Ждём игроков…</h3>)
        )}
      </div>
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
