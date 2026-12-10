import './style.css'
import { SynthAudio } from './audio'
import { Game, type Mode, type Snapshot } from './game'

const byId = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`Missing element #${id}`)
  return el as T
}

const canvas = byId<HTMLCanvasElement>('game-canvas')
const hud = byId('hud')
const banner = byId('banner')
const bannerTitle = byId('banner-title')
const bannerSub = byId('banner-sub')
const titleScreen = byId('screen-title')
const pauseScreen = byId('screen-pause')
const overScreen = byId('screen-over')
const scoreEl = byId('hud-score')
const waveEl = byId('hud-wave')
const livesEl = byId('hud-lives')
const bombsEl = byId('hud-bombs')
const bestEl = byId('hud-best')

const audio = new SynthAudio()
let lastHud = ''

const pad = (n: number): string => String(n).padStart(6, '0')

const game = new Game(canvas, audio, {
  onMode(mode: Mode): void {
    titleScreen.classList.toggle('hidden', mode !== 'title')
    pauseScreen.classList.toggle('hidden', mode !== 'paused')
    overScreen.classList.toggle('hidden', mode !== 'gameover')
    hud.classList.toggle('hidden', mode === 'title')
    if (mode === 'gameover') {
      const s = game.snapshot()
      byId('final-score').textContent = String(s.score)
      byId('final-wave').textContent = String(s.wave)
      byId('final-best').textContent = String(s.best)
    }
  },
  onFrame(s: Snapshot): void {
    const key = `${s.score}|${s.wave}|${s.lives}|${s.bombs}|${s.best}`
    if (key !== lastHud) {
      lastHud = key
      scoreEl.textContent = pad(s.score)
      bestEl.textContent = pad(s.best)
      waveEl.textContent = String(s.wave).padStart(2, '0')
      livesEl.textContent = '◆'.repeat(Math.max(0, s.lives))
      bombsEl.textContent = '●'.repeat(Math.max(0, s.bombs))
    }
  },
  onBanner(title: string, sub: string): void {
    bannerTitle.textContent = title
    bannerSub.textContent = sub
    banner.classList.toggle('hidden', !title)
  },
})

const begin = (): void => {
  audio.resume()
  game.start()
}

byId('btn-play').addEventListener('click', begin)
byId('btn-restart').addEventListener('click', begin)
byId('btn-resume').addEventListener('click', () => game.togglePause())

const keyMap: Record<string, string> = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  Space: 'fire', KeyF: 'fire',
  KeyB: 'bomb',
}

window.addEventListener('keydown', (e: KeyboardEvent): void => {
  if (e.code === 'Enter') {
    if (game.snapshot().mode === 'title' || game.snapshot().mode === 'gameover') begin()
    return
  }
  if (e.code === 'KeyP') {
    game.togglePause()
    return
  }
  if (e.code === 'KeyM') {
    game.toggleMute()
    return
  }
  const action = keyMap[e.code]
  if (!action) return
  e.preventDefault()
  audio.resume()
  game.setKey(action, true)
})

window.addEventListener('keyup', (e: KeyboardEvent): void => {
  const action = keyMap[e.code]
  if (!action) return
  e.preventDefault()
  game.setKey(action, false)
})

window.addEventListener('blur', (): void => {
  for (const action of Object.values(keyMap)) game.setKey(action, false)
})

for (const button of document.querySelectorAll<HTMLButtonElement>('.touch[data-action]')) {
  const action = button.dataset.action
  if (!action) continue
  const release = (e: PointerEvent): void => {
    e.preventDefault()
    game.setTouch(action, false)
  }
  button.addEventListener('pointerdown', (e: PointerEvent): void => {
    e.preventDefault()
    audio.resume()
    button.setPointerCapture(e.pointerId)
    game.setTouch(action, true)
  })
  button.addEventListener('pointerup', release)
  button.addEventListener('pointercancel', release)
  button.addEventListener('lostpointercapture', release)
}

const debug = game.debug()
;(window as unknown as { __planetguard: typeof debug }).__planetguard = debug
