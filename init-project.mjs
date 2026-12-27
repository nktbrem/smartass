import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

// First launch on the Mac completes repository setup. Git is optional for playing.
if (!existsSync('.git')) {
  const result = spawnSync('git', ['init', '-q'], { stdio: 'inherit' })
  if (result.status !== 0) console.warn('Git не инициализирован. Игра продолжит запуск.')
}
