import type { SynthAudio } from './audio'

export type Mode = 'title' | 'playing' | 'paused' | 'gameover'

export interface Snapshot {
  mode: Mode
  score: number
  best: number
  wave: number
  lives: number
  bombs: number
  enemies: number
  humans: number
  carried: number
}

interface Callbacks {
  onMode(mode: Mode): void
  onFrame(snapshot: Snapshot): void
  onBanner(title: string, sub: string): void
}

interface Bullet { x: number; y: number; vx: number; vy: number; life: number }
interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number }
interface Floater { x: number; y: number; text: string; life: number; color: string }
type AlienKind = 'lander' | 'hunter'
interface Alien {
  id: number
  kind: AlienKind
  x: number
  y: number
  vx: number
  vy: number
  hp: number
  carrying: number | null
  phase: number
}
type HumanState = 'walk' | 'captured' | 'falling' | 'escort'
interface Human {
  id: number
  x: number
  y: number
  vy: number
  dir: number
  state: HumanState
  carrier: number | null
}

const clamp = (v: number, low: number, high: number): number => Math.max(low, Math.min(high, v))
const mod = (v: number, n: number): number => ((v % n) + n) % n

export class Game {
  private ctx: CanvasRenderingContext2D
  private canvas: HTMLCanvasElement
  private audio: SynthAudio
  private callbacks: Callbacks
  private W = 1280
  private H = 720
  private worldW = 5120
  private dpr = 1
  private terrain = new Float32Array(0)
  private stars: { x: number; y: number; depth: number; size: number }[] = []

  private mode: Mode = 'title'
  private score = 0
  private best = 0
  private wave = 1
  private lives = 3
  private bombs = 2
  private waveSpawned = 0
  private waveKilled = 0
  private quota = 10
  private waveState: 'active' | 'cleared' = 'active'
  private transition = 0
  private spawnTimer = 1
  private hunterTimer = 16
  private fireCooldown = 0
  private invuln = 0
  private flash = 0
  private cameraX = 0
  private nextId = 1
  private last = performance.now()
  private bannerTimer = 0

  private ship = { x: 0, y: 0, vx: 0, vy: 0, facing: 1, thrust: 0 }
  private bullets: Bullet[] = []
  private aliens: Alien[] = []
  private humans: Human[] = []
  private particles: Particle[] = []
  private floaters: Floater[] = []
  private keys = new Set<string>()
  private touch = new Set<string>()

  constructor(canvas: HTMLCanvasElement, audio: SynthAudio, callbacks: Callbacks) {
    this.canvas = canvas
    this.audio = audio
    this.callbacks = callbacks
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('Canvas 2D is required')
    this.ctx = ctx
    try {
      this.best = Number(localStorage.getItem('planetguard.best') ?? 0) || 0
    } catch {
      this.best = 0
    }
    this.resize()
    this.seedActors()
    window.addEventListener('resize', () => this.resize())
    requestAnimationFrame(this.loop)
  }

  private loop = (now: number): void => {
    const dt = clamp((now - this.last) / 1000, 0, 0.034)
    this.last = now
    this.update(dt)
    this.render()
    this.callbacks.onFrame(this.snapshot())
    requestAnimationFrame(this.loop)
  }

  private resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.W = Math.max(320, this.canvas.clientWidth || window.innerWidth)
    this.H = Math.max(360, this.canvas.clientHeight || window.innerHeight)
    this.worldW = Math.max(3600, this.W * 4)
    this.canvas.width = Math.round(this.W * this.dpr)
    this.canvas.height = Math.round(this.H * this.dpr)
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    this.buildTerrain()
    this.buildStars()
    if (this.ship.x === 0) this.ship.x = this.W * 0.5
    if (this.ship.y === 0) this.ship.y = this.H * 0.35
  }

  private buildTerrain(): void {
    const count = Math.max(64, Math.ceil(this.worldW / 16))
    this.terrain = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const x = (i / count) * this.worldW
      const ridge = 20 * Math.sin(x * 0.0031 + 0.7) + 12 * Math.sin(x * 0.0093 + 2.1) + 6 * Math.sin(x * 0.021 + 1.2)
      const peakWave = Math.sin(x * 0.0017 + 4.2)
      const peak = peakWave > 0.86 ? (peakWave - 0.86) * 280 : 0
      this.terrain[i] = clamp(this.H - 86 - ridge - peak, this.H * 0.6, this.H - 46)
    }
  }

  private buildStars(): void {
    let seed = 7319
    const rand = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed / 0x7fffffff
    }
    this.stars = Array.from({ length: 170 }, () => ({
      x: rand() * this.W,
      y: rand() * this.H * 0.78,
      depth: 0.16 + rand() * 0.65,
      size: rand() > 0.9 ? 2 : 1,
    }))
  }

  private groundY(worldX: number): number {
    const n = this.terrain.length
    const pos = mod(worldX, this.worldW) / this.worldW * n
    const i = Math.floor(pos)
    const f = pos - i
    return this.terrain[i % n] * (1 - f) + this.terrain[(i + 1) % n] * f
  }

  private wrap(x: number): number { return mod(x, this.worldW) }
  private delta(from: number, to: number): number {
    let d = to - from
    if (d > this.worldW / 2) d -= this.worldW
    if (d < -this.worldW / 2) d += this.worldW
    return d
  }
  private screenX(x: number): number { return mod(x - this.cameraX, this.worldW) }
  private pressed(action: string): boolean { return this.keys.has(action) || this.touch.has(action) }

  private seedActors(): void {
    this.aliens = []
    this.humans = []
    this.bullets = []
    this.particles = []
    this.floaters = []
    this.ship = { x: this.W * 0.5, y: this.H * 0.34, vx: 70, vy: 0, facing: 1, thrust: 0 }
    this.cameraX = this.wrap(this.ship.x - this.W * 0.5)
    for (let i = 0; i < 9; i++) {
      const x = this.wrap((i + 0.4) * this.worldW / 9)
      this.humans.push({ id: this.nextId++, x, y: this.groundY(x) - 9, vy: 0, dir: i % 2 ? 1 : -1, state: 'walk', carrier: null })
    }
    for (let i = 0; i < 3; i++) {
      const x = this.wrap(this.ship.x + (i + 1) * 210)
      this.aliens.push({ id: this.nextId++, kind: 'lander', x, y: 90 + i * 40, vx: -30, vy: 0, hp: 1, carrying: null, phase: i })
    }
  }

  start(): void {
    this.seedActors()
    this.score = 0
    this.wave = 1
    this.lives = 3
    this.bombs = 2
    this.waveSpawned = 0
    this.waveKilled = 0
    this.quota = 10
    this.waveState = 'active'
    this.transition = 0
    this.spawnTimer = 0.9
    this.hunterTimer = 16
    this.fireCooldown = 0
    this.invuln = 1.2
    this.flash = 0
    this.setMode('playing')
    this.banner('WAVE 01', 'DEFEND THE PERIMETER')
    this.audio.play('wave')
  }

  private setMode(mode: Mode): void {
    this.mode = mode
    this.callbacks.onMode(mode)
  }

  togglePause(): void {
    if (this.mode === 'playing') this.setMode('paused')
    else if (this.mode === 'paused') {
      this.last = performance.now()
      this.setMode('playing')
    }
  }

  toggleMute(): boolean {
    this.audio.muted = !this.audio.muted
    if (!this.audio.muted) this.audio.resume()
    return this.audio.muted
  }

  setKey(action: string, down: boolean): void { this.input(this.keys, action, down) }
  setTouch(action: string, down: boolean): void { this.input(this.touch, action, down) }

  private input(set: Set<string>, action: string, down: boolean): void {
    const wasDown = this.pressed(action)
    if (down) set.add(action)
    else set.delete(action)
    if (action === 'bomb' && down && !wasDown && this.mode === 'playing') this.useBomb()
  }

  private addScore(points: number): void {
    this.score += points
    if (this.score > this.best) {
      this.best = this.score
      try { localStorage.setItem('planetguard.best', String(this.best)) } catch { /* storage disabled */ }
    }
  }

  private addFloat(x: number, y: number, text: string, color: string): void {
    this.floaters.push({ x, y, text, color, life: 1.2 })
  }

  private burst(x: number, y: number, color: string, count: number, power = 150): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2
      const speed = power * (0.25 + Math.random())
      this.particles.push({
        x, y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        life: 0.35 + Math.random() * 0.55,
        max: 0.9,
        color,
        size: 1 + Math.random() * 2.5,
      })
    }
  }

  private banner(title: string, sub: string): void {
    this.bannerTimer = 2.1
    this.callbacks.onBanner(title, sub)
  }

  private update(dt: number): void {
    if (this.mode === 'playing') this.updatePlay(dt)
    else if (this.mode === 'title' || this.mode === 'gameover') this.updateDemo(dt)

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]
      p.life -= dt
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.vx *= Math.pow(0.2, dt)
      p.vy *= Math.pow(0.2, dt)
      if (p.life <= 0) this.particles.splice(i, 1)
    }
    for (let i = this.floaters.length - 1; i >= 0; i--) {
      const f = this.floaters[i]
      f.life -= dt
      f.y -= 26 * dt
      if (f.life <= 0) this.floaters.splice(i, 1)
    }
    this.flash = Math.max(0, this.flash - dt * 1.8)
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt
      if (this.bannerTimer <= 0) this.callbacks.onBanner('', '')
    }
  }

  private updateDemo(dt: number): void {
    this.ship.x = this.wrap(this.ship.x + (52 + Math.sin(performance.now() * 0.0004) * 25) * dt)
    this.ship.y = this.H * 0.34 + Math.sin(performance.now() * 0.0011) * 26
    this.ship.facing = 1
    this.ship.vx = 60
    this.cameraX = this.wrap(this.ship.x - this.W * 0.5)
    for (const a of this.aliens) {
      a.phase += dt
      a.x = this.wrap(a.x + a.vx * dt)
      a.y += Math.sin(a.phase) * 8 * dt
      a.y = clamp(a.y, 50, this.groundY(a.x) - 30)
    }
    for (const h of this.humans) {
      h.x = this.wrap(h.x + h.dir * 8 * dt)
      h.y = this.groundY(h.x) - 9
    }
  }

  private updatePlay(dt: number): void {
    this.fireCooldown = Math.max(0, this.fireCooldown - dt)
    this.invuln = Math.max(0, this.invuln - dt)

    if (this.waveState === 'cleared') {
      this.transition -= dt
      if (this.transition <= 0) this.advanceWave()
    } else {
      this.spawnTimer -= dt
      this.hunterTimer -= dt
      const landers = this.aliens.filter((a) => a.kind === 'lander' && a.carrying === null).length
      if (this.spawnTimer <= 0 && this.waveSpawned < this.quota && landers < 3 + Math.min(3, this.wave)) {
        this.spawnLander()
        this.spawnTimer = Math.max(0.75, 2.3 - this.wave * 0.14) + Math.random() * 0.5
      }
      if (this.hunterTimer <= 0 && this.wave >= 2) {
        this.spawnHunter()
        this.hunterTimer = Math.max(9, 19 - this.wave)
      }
    }

    this.updateShip(dt)
    this.updateBullets(dt)
    this.updateAliens(dt)
    this.updateHumans(dt)
    this.checkCollisions()
    this.cameraX = this.wrap(this.ship.x - this.W * 0.5 + this.ship.vx * 0.18)

    if (this.waveState === 'active' && this.waveKilled >= this.quota) {
      this.waveState = 'cleared'
      this.transition = 2.2
      this.banner('WAVE CLEAR', 'BOMB SUPPLY RESTORED')
    }
  }

  private updateShip(dt: number): void {
    let ax = 0
    let ay = 0
    if (this.pressed('left')) ax -= 1
    if (this.pressed('right')) ax += 1
    if (this.pressed('up')) ay -= 1
    if (this.pressed('down')) ay += 1
    this.ship.thrust = Math.abs(ax) + Math.abs(ay)

    this.ship.vx = clamp(this.ship.vx + ax * 760 * dt, -350, 350)
    this.ship.vy = clamp(this.ship.vy + ay * 660 * dt, -290, 290)
    if (ax === 0) this.ship.vx *= Math.pow(0.045, dt)
    if (ay === 0) this.ship.vy *= Math.pow(0.08, dt)
    if (ax !== 0) this.ship.facing = ax > 0 ? 1 : -1

    this.ship.x = this.wrap(this.ship.x + this.ship.vx * dt)
    this.ship.y += this.ship.vy * dt
    const floor = this.groundY(this.ship.x) - 13
    if (this.ship.y > floor) {
      if (this.ship.vy > 42) {
        this.ship.y = floor
        this.loseLife('TERRAIN IMPACT')
        return
      }
      this.ship.y = floor
      this.ship.vy = 0
    }
    if (this.ship.y < 24) {
      this.ship.y = 24
      this.ship.vy = Math.max(0, this.ship.vy)
    }

    if (this.pressed('fire') && this.fireCooldown <= 0) this.shoot()
    if (this.ship.thrust > 0 && Math.random() < 0.6) {
      this.particles.push({
        x: this.ship.x - this.ship.facing * 13,
        y: this.ship.y + (Math.random() - 0.5) * 5,
        vx: -this.ship.facing * 60 + (Math.random() - 0.5) * 30,
        vy: (Math.random() - 0.5) * 30,
        life: 0.22,
        max: 0.22,
        color: '#62b9ff',
        size: 1.5,
      })
    }
  }

  private shoot(): void {
    this.fireCooldown = 0.15
    this.bullets.push({
      x: this.ship.x + this.ship.facing * 16,
      y: this.ship.y,
      vx: this.ship.facing * 780 + this.ship.vx * 0.2,
      vy: this.ship.vy * 0.12,
      life: 1.25,
    })
    this.audio.play('shoot')
  }

  private updateBullets(dt: number): void {
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i]
      b.x = this.wrap(b.x + b.vx * dt)
      b.y += b.vy * dt
      b.life -= dt
      let consumed = b.life <= 0 || b.y < 0 || b.y > this.H
      for (let j = this.aliens.length - 1; j >= 0 && !consumed; j--) {
        const a = this.aliens[j]
        if (Math.abs(this.delta(b.x, a.x)) < 19 && Math.abs(b.y - a.y) < 18) {
          a.hp--
          this.audio.play('hit')
          this.burst(a.x, a.y, '#ffd166', 5, 90)
          if (a.hp <= 0) this.killAlien(a, j, true)
          consumed = true
        }
      }
      if (consumed) this.bullets.splice(i, 1)
    }
  }

  private spawnLander(): void {
    const nearby = this.humans.filter((h) => h.state === 'walk' && Math.abs(this.delta(this.ship.x, h.x)) < this.W * 0.9)
    const pool = nearby.length ? nearby : this.humans.filter((h) => h.state === 'walk')
    const target = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null
    const x = target ? this.wrap(target.x + (Math.random() < 0.5 ? -1 : 1) * (75 + Math.random() * 70)) : this.wrap(this.ship.x + 240)
    const y = target ? clamp(target.y - 145, 60, this.H - 180) : 90
    this.aliens.push({
      id: this.nextId++, kind: 'lander', x, y,
      vx: target ? Math.sign(this.delta(x, target.x)) * 70 : -50,
      vy: 10, hp: 1, carrying: null, phase: Math.random() * 6,
    })
    this.waveSpawned++
  }

  private spawnHunter(x = this.wrap(this.ship.x + (Math.random() < 0.5 ? -1 : 1) * this.W * 0.45), y = 70 + Math.random() * 60): void {
    this.aliens.push({ id: this.nextId++, kind: 'hunter', x, y, vx: 0, vy: 0, hp: 2, carrying: null, phase: 0 })
    this.addFloat(x, y, 'MUTANT HUNTER', '#ff6b6b')
  }

  private updateAliens(dt: number): void {
    for (let i = this.aliens.length - 1; i >= 0; i--) {
      const a = this.aliens[i]
      a.phase += dt
      if (a.kind === 'hunter') {
        const dx = this.delta(a.x, this.ship.x)
        const dy = this.ship.y - a.y
        const speed = 205 + this.wave * 12
        a.vx += (clamp(dx * 2.4, -speed, speed) - a.vx) * Math.min(1, dt * 3)
        a.vy += (clamp(dy * 2.2, -speed * 0.8, speed * 0.8) - a.vy) * Math.min(1, dt * 3)
        a.x = this.wrap(a.x + a.vx * dt)
        a.y += a.vy * dt
        if (a.y < 28) { a.y = 28; a.vy = Math.abs(a.vy) }
        const floor = this.groundY(a.x) - 18
        if (a.y > floor) { a.y = floor; a.vy = -Math.abs(a.vy) }
        continue
      }

      if (a.carrying !== null) {
        a.vy = -(82 + this.wave * 4)
        a.vx = Math.sin(a.phase * 2.2) * 32
        a.x = this.wrap(a.x + a.vx * dt)
        a.y += a.vy * dt
        if (a.y <= 26) this.mutateCarried(a, i)
        continue
      }

      let target: Human | null = null
      let best = Infinity
      for (const h of this.humans) {
        if (h.state !== 'walk') continue
        const d = Math.abs(this.delta(a.x, h.x))
        if (d < best) { best = d; target = h }
      }
      const speed = 88 + this.wave * 9
      if (target) {
        const dx = this.delta(a.x, target.x)
        const dy = target.y - 26 - a.y
        a.vx += (clamp(dx * 2.5, -speed, speed) - a.vx) * Math.min(1, dt * 2.5)
        a.vy += (clamp(dy * 2.1, -speed, speed) - a.vy) * Math.min(1, dt * 2.5)
        if (Math.abs(dx) < 16 && Math.abs(dy) < 22) {
          target.state = 'captured'
          target.carrier = a.id
          a.carrying = target.id
          a.vy = -80
          this.audio.play('grab')
          this.addFloat(a.x, a.y - 10, 'COLONIST TAKEN', '#ff5f9e')
        }
      } else {
        a.vx = Math.sin(a.phase) * 50
      }
      a.x = this.wrap(a.x + a.vx * dt)
      a.y += a.vy * dt
      a.y = clamp(a.y, 46, this.groundY(a.x) - 22)
    }
  }

  private mutateCarried(a: Alien, alienIndex: number): void {
    const hIndex = this.humans.findIndex((h) => h.id === a.carrying)
    if (hIndex >= 0) {
      const h = this.humans[hIndex]
      this.addFloat(h.x, h.y, 'MUTATED', '#ff6b6b')
      this.spawnHunter(h.x, h.y)
      this.humans.splice(hIndex, 1)
    }
    this.burst(a.x, a.y, '#ff5f9e', 18, 180)
    this.aliens.splice(alienIndex, 1)
    this.flash = Math.max(this.flash, 0.32)
    this.audio.play('mutate')
  }

  private killAlien(a: Alien, index: number, scored: boolean): void {
    if (a.carrying !== null) {
      const h = this.humans.find((human) => human.id === a.carrying)
      if (h) { h.state = 'falling'; h.carrier = null; h.vy = -35 }
    }
    this.burst(a.x, a.y, a.kind === 'hunter' ? '#ff6b6b' : '#ff5f9e', 16, 170)
    this.aliens.splice(index, 1)
    if (scored) {
      this.addScore(a.kind === 'hunter' ? 320 : 150)
      this.waveKilled++
    }
    this.audio.play('boom')
  }

  private updateHumans(dt: number): void {
    for (const h of this.humans) {
      if (h.state === 'walk') {
        h.x = this.wrap(h.x + h.dir * 11 * dt)
        h.y = this.groundY(h.x) - 9
        if (Math.floor(h.x / 90) !== Math.floor((h.x - h.dir * 11 * dt) / 90)) h.dir *= -1
      } else if (h.state === 'captured') {
        const carrier = this.aliens.find((a) => a.id === h.carrier)
        if (!carrier) { h.state = 'falling'; h.carrier = null; h.vy = 0 }
        else { h.x = carrier.x; h.y = carrier.y + 23 }
      } else if (h.state === 'falling') {
        h.vy += 300 * dt
        h.y += h.vy * dt
        const caught = Math.abs(this.delta(h.x, this.ship.x)) < 27 && this.ship.y > h.y + 3 && this.ship.y < h.y + 85
        if (caught) {
          h.state = 'escort'
          this.addFloat(h.x, h.y, 'INTERCEPT', '#67f7e2')
          this.audio.play('rescue')
        }
        const ground = this.groundY(h.x) - 9
        if (h.y >= ground) { h.y = ground; h.vy = 0; h.state = 'walk' }
      } else {
        h.x = this.ship.x
        h.y = this.ship.y + 21
        if (this.ship.y > this.groundY(this.ship.x) - 54) {
          h.state = 'walk'
          h.y = this.groundY(h.x) - 9
          h.vy = 0
          this.addScore(500)
          this.addFloat(h.x, h.y - 12, 'RESCUED +500', '#ffd166')
          this.audio.play('rescue')
        }
      }
    }
  }

  private checkCollisions(): void {
    if (this.invuln > 0) return
    for (const a of this.aliens) {
      if (Math.abs(this.delta(a.x, this.ship.x)) < 19 && Math.abs(a.y - this.ship.y) < 16) {
        this.loseLife(a.kind === 'hunter' ? 'HUNTER CONTACT' : 'COLLISION')
        return
      }
    }
  }

  private loseLife(reason: string): void {
    if (this.mode !== 'playing') return
    this.lives--
    this.bombs = 2
    this.invuln = 2.5
    this.flash = 0.55
    this.burst(this.ship.x, this.ship.y, '#67f7e2', 26, 220)
    this.addFloat(this.ship.x, this.ship.y, reason, '#ff6b6b')
    this.audio.play('crash')
    if (this.lives <= 0) {
      this.setMode('gameover')
      return
    }
    this.ship.vx = 0
    this.ship.vy = 0
    this.ship.y = this.H * 0.32
  }

  private useBomb(): void {
    if (this.bombs <= 0) return
    this.bombs--
    this.flash = 1
    this.bullets = []
    this.audio.play('bomb')
    for (let i = this.aliens.length - 1; i >= 0; i--) {
      const a = this.aliens[i]
      const sx = this.screenX(a.x)
      if (sx > -30 && sx < this.W + 30) this.killAlien(a, i, true)
    }
    this.burst(this.ship.x, this.ship.y, '#ffffff', 32, 300)
  }

  private advanceWave(): void {
    for (let i = this.aliens.length - 1; i >= 0; i--) {
      const a = this.aliens[i]
      if (a.carrying !== null) {
        const h = this.humans.find((human) => human.id === a.carrying)
        if (h) { h.state = 'falling'; h.carrier = null; h.vy = -20 }
      }
      this.addScore(40)
      this.aliens.splice(i, 1)
    }
    this.wave++
    this.waveSpawned = 0
    this.waveKilled = 0
    this.quota = 8 + this.wave * 2
    this.bombs = 2
    this.spawnTimer = 0.6
    this.hunterTimer = Math.max(9, 19 - this.wave)
    this.waveState = 'active'
    this.banner(`WAVE ${String(this.wave).padStart(2, '0')}`, 'HOLD THE LINE')
    this.audio.play('wave')
  }

  snapshot(): Snapshot {
    return {
      mode: this.mode,
      score: this.score,
      best: this.best,
      wave: this.wave,
      lives: this.lives,
      bombs: this.bombs,
      enemies: this.aliens.length,
      humans: this.humans.length,
      carried: this.aliens.filter((a) => a.carrying !== null).length,
    }
  }

  debug() {
    return {
      start: () => this.start(),
      state: () => ({
        ...this.snapshot(),
        cameraX: this.cameraX,
        worldW: this.worldW,
        ship: { ...this.ship },
        aliens: this.aliens.map((a) => ({ kind: a.kind, x: a.x, y: a.y, carrying: a.carrying })),
        humans: this.humans.map((h) => ({ x: h.x, y: h.y, state: h.state })),
      }),
      spawnCarrier: () => this.debugSpawnCarrier(),
      clearEnemies: () => { this.aliens = [] },
      addScore: (points: number) => this.addScore(points),
      setBombs: (n: number) => { this.bombs = n },
    }
  }

  private debugSpawnCarrier(): void {
    const h = this.humans.find((human) => human.state === 'walk' && Math.abs(this.delta(human.x, this.ship.x)) < this.W * 0.4)
      ?? this.humans.find((human) => human.state === 'walk')
    if (!h) return
    h.x = this.wrap(this.ship.x + 105)
    h.y = clamp(this.ship.y - 58, 55, this.groundY(h.x) - 30)
    h.state = 'captured'
    h.carrier = this.nextId
    this.aliens.push({
      id: this.nextId++, kind: 'lander', x: h.x, y: h.y - 23,
      vx: 0, vy: -80, hp: 1, carrying: h.id, phase: 0,
    })
    this.cameraX = this.wrap(this.ship.x - this.W * 0.5)
  }

  private render(): void {
    const ctx = this.ctx
    const bg = ctx.createLinearGradient(0, 0, 0, this.H)
    bg.addColorStop(0, '#040713')
    bg.addColorStop(0.55, '#07152a')
    bg.addColorStop(1, '#0a2030')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, this.W, this.H)

    const neb = ctx.createRadialGradient(this.W * 0.24, this.H * 0.2, 10, this.W * 0.24, this.H * 0.2, this.W * 0.45)
    neb.addColorStop(0, 'rgba(38, 100, 130, 0.22)')
    neb.addColorStop(1, 'rgba(4, 8, 20, 0)')
    ctx.fillStyle = neb
    ctx.fillRect(0, 0, this.W, this.H)

    for (const s of this.stars) {
      const sx = mod(s.x - this.cameraX * s.depth, this.W)
      ctx.fillStyle = `rgba(190, 235, 255, ${0.25 + s.depth * 0.65})`
      ctx.fillRect(sx, s.y, s.size, s.size)
    }

    this.drawTerrain()
    for (const h of this.humans) this.drawHuman(h)
    for (const a of this.aliens) this.drawAlien(a)
    for (const b of this.bullets) this.drawBullet(b)
    this.drawShip()
    this.drawParticles()
    this.drawFloaters()
    this.drawScanStrip()

    if (this.flash > 0) {
      ctx.fillStyle = `rgba(190, 255, 245, ${this.flash * 0.34})`
      ctx.fillRect(0, 0, this.W, this.H)
    }
  }

  private drawTerrain(): void {
    const ctx = this.ctx
    ctx.beginPath()
    ctx.moveTo(0, this.H)
    for (let sx = 0; sx <= this.W + 6; sx += 6) {
      ctx.lineTo(sx, this.groundY(this.cameraX + sx))
    }
    ctx.lineTo(this.W, this.H)
    ctx.closePath()
    const fill = ctx.createLinearGradient(0, this.H - 180, 0, this.H)
    fill.addColorStop(0, '#123a43')
    fill.addColorStop(1, '#06131f')
    ctx.fillStyle = fill
    ctx.fill()

    ctx.beginPath()
    for (let sx = 0; sx <= this.W + 6; sx += 6) {
      const y = this.groundY(this.cameraX + sx)
      if (sx === 0) ctx.moveTo(sx, y)
      else ctx.lineTo(sx, y)
    }
    ctx.strokeStyle = '#63e8c2'
    ctx.lineWidth = 2
    ctx.shadowBlur = 12
    ctx.shadowColor = '#39c9ad'
    ctx.stroke()
    ctx.shadowBlur = 0

    const spacing = 180
    for (let wx = Math.floor(this.cameraX / spacing) * spacing; wx < this.cameraX + this.W + spacing; wx += spacing) {
      const world = this.wrap(wx)
      const sx = this.screenX(wx)
      const base = this.groundY(world)
      const height = 12 + (Math.floor(world / spacing) % 5) * 6
      ctx.fillStyle = '#0a2a35'
      ctx.fillRect(sx - 7, base - height, 14, height + 3)
      ctx.fillStyle = '#ffd166'
      ctx.fillRect(sx - 2, base - height + 3, 4, 3)
    }
  }

  private drawHuman(h: Human): void {
    const sx = this.screenX(h.x)
    if (sx < -20 || sx > this.W + 20) return
    const ctx = this.ctx
    ctx.save()
    ctx.translate(sx, h.y)
    if (h.state === 'falling') ctx.rotate(Math.sin(performance.now() * 0.01) * 0.3)
    ctx.fillStyle = h.state === 'escort' ? '#9effdf' : '#ffd166'
    ctx.beginPath()
    ctx.arc(0, -5, 3.2, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillRect(-2.3, -2, 4.6, 7)
    ctx.strokeStyle = ctx.fillStyle
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(-2, 5); ctx.lineTo(-4, 9)
    ctx.moveTo(2, 5); ctx.lineTo(4, 9)
    ctx.stroke()
    ctx.restore()
  }

  private drawAlien(a: Alien): void {
    const sx = this.screenX(a.x)
    if (sx < -40 || sx > this.W + 40) return
    const ctx = this.ctx
    ctx.save()
    ctx.translate(sx, a.y)
    if (a.kind === 'hunter') {
      ctx.rotate(Math.atan2(a.vy, Math.abs(a.vx) + 1) * 0.35)
      ctx.fillStyle = '#ff6b6b'
      ctx.beginPath()
      ctx.moveTo(18, 0)
      ctx.lineTo(-10, -12)
      ctx.lineTo(-5, 0)
      ctx.lineTo(-10, 12)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = '#ffe2e2'
      ctx.fillRect(4, -3, 4, 3)
      ctx.fillRect(4, 3, 4, 3)
    } else {
      if (a.carrying !== null) {
        ctx.strokeStyle = 'rgba(255, 95, 158, 0.72)'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.moveTo(0, 10)
        ctx.lineTo(0, 25)
        ctx.stroke()
        ctx.shadowBlur = 16
        ctx.shadowColor = '#ff5f9e'
      }
      ctx.fillStyle = '#ff5f9e'
      ctx.beginPath()
      ctx.ellipse(0, 0, 17, 8, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.ellipse(0, -6, 7, 7, 0, Math.PI, 0)
      ctx.fill()
      ctx.shadowBlur = 0
      ctx.fillStyle = '#151127'
      ctx.fillRect(-7, -2, 4, 4)
      ctx.fillRect(3, -2, 4, 4)
      ctx.fillStyle = '#ffe6f2'
      ctx.fillRect(-6, -1, 2, 2)
      ctx.fillRect(4, -1, 2, 2)
    }
    ctx.restore()
  }

  private drawBullet(b: Bullet): void {
    const sx = this.screenX(b.x)
    if (sx < -10 || sx > this.W + 10) return
    const ctx = this.ctx
    ctx.strokeStyle = '#d8ff70'
    ctx.lineWidth = 3
    ctx.shadowBlur = 10
    ctx.shadowColor = '#b7ff3d'
    ctx.beginPath()
    ctx.moveTo(sx, b.y)
    ctx.lineTo(sx - Math.sign(b.vx) * 14, b.y - b.vy * 0.012)
    ctx.stroke()
    ctx.shadowBlur = 0
  }

  private drawShip(): void {
    const sx = this.screenX(this.ship.x)
    const ctx = this.ctx
    ctx.save()
    ctx.translate(sx, this.ship.y)
    ctx.scale(this.ship.facing, 1)
    if (this.invuln > 0 && Math.floor(this.invuln * 11) % 2 === 0) ctx.globalAlpha = 0.35
    if (this.ship.thrust > 0) {
      ctx.fillStyle = '#55b8ff'
      ctx.beginPath()
      ctx.moveTo(-10, -4)
      ctx.lineTo(-20 - Math.random() * 10, 0)
      ctx.lineTo(-10, 4)
      ctx.fill()
    }
    ctx.shadowBlur = 15
    ctx.shadowColor = '#67f7e2'
    ctx.fillStyle = '#dffcff'
    ctx.beginPath()
    ctx.moveTo(18, 0)
    ctx.lineTo(-10, -10)
    ctx.lineTo(-5, 0)
    ctx.lineTo(-10, 10)
    ctx.closePath()
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.fillStyle = '#1b6f92'
    ctx.beginPath()
    ctx.moveTo(9, 0)
    ctx.lineTo(-3, -4)
    ctx.lineTo(-3, 4)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }

  private drawParticles(): void {
    const ctx = this.ctx
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    for (const p of this.particles) {
      const sx = this.screenX(p.x)
      if (sx < -10 || sx > this.W + 10) continue
      ctx.globalAlpha = clamp(p.life / p.max, 0, 1)
      ctx.fillStyle = p.color
      ctx.fillRect(sx, p.y, p.size, p.size)
    }
    ctx.restore()
  }

  private drawFloaters(): void {
    const ctx = this.ctx
    ctx.textAlign = 'center'
    ctx.font = 'bold 13px "Trebuchet MS", sans-serif'
    for (const f of this.floaters) {
      const sx = this.screenX(f.x)
      if (sx < -80 || sx > this.W + 80) continue
      ctx.globalAlpha = clamp(f.life, 0, 1)
      ctx.fillStyle = f.color
      ctx.fillText(f.text, sx, f.y)
    }
    ctx.globalAlpha = 1
  }

  private drawScanStrip(): void {
    const ctx = this.ctx
    const x0 = 14
    const y0 = 68
    const w = this.W - 28
    const h = 22
    ctx.fillStyle = 'rgba(3, 16, 27, 0.78)'
    ctx.fillRect(x0, y0, w, h)
    ctx.strokeStyle = 'rgba(103, 247, 226, 0.55)'
    ctx.lineWidth = 1
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, w - 1, h - 1)

    const sx = (worldX: number): number => x0 + mod(worldX, this.worldW) / this.worldW * w
    for (const hm of this.humans) {
      ctx.fillStyle = '#ffd166'
      ctx.fillRect(sx(hm.x) - 1, y0 + h - 5, 3, 3)
    }
    for (const a of this.aliens) {
      ctx.fillStyle = a.carrying !== null ? '#fff3b0' : a.kind === 'hunter' ? '#ff6b6b' : '#ff5f9e'
      const size = a.carrying !== null ? 5 : 3
      ctx.fillRect(sx(a.x) - size / 2, y0 + 3, size, size)
    }
    const viewW = this.W / this.worldW * w
    const viewX = sx(this.cameraX)
    ctx.strokeStyle = '#67f7e2'
    ctx.lineWidth = 2
    ctx.strokeRect(viewX, y0 + 1, viewW, h - 2)
    if (viewX + viewW > x0 + w) ctx.strokeRect(x0, y0 + 1, viewX + viewW - (x0 + w), h - 2)

    ctx.fillStyle = '#67f7e2'
    ctx.fillRect(sx(this.ship.x) - 2, y0 + h / 2 - 2, 5, 5)
    ctx.font = '9px "Trebuchet MS", sans-serif'
    ctx.fillStyle = 'rgba(180, 235, 240, 0.72)'
    ctx.textAlign = 'left'
    ctx.fillText('SCAN', x0 + 5, y0 + h - 5)
  }
}
