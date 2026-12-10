# Planet Guard — original-code arcade surface defense

Original homage to the side-scrolling surface-defense arcade shape. All code, art,
and sound are generated here: Canvas 2D shapes, WebAudio oscillators, no assets,
no external fonts, no framework.

- Stack: Vite + TypeScript + vanilla DOM.
- Base path: `/planetguard/`.
- Deploy target: `nest:/var/www/jumex-landing/planetguard/`.
- Controls: arrows/WASD thrust and altitude, Space fire, B smart bomb, P pause,
  M mute; touch pads on coarse pointers.
- Core loop: wrap-around world, terrain collision, escorting captured colonists,
  mutating hunters, escalating waves, 3 lives, localStorage high score.
