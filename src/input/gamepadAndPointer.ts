/** Standard Gamepad layout. Stick vectors keep their direction across the dead zone. */
const deadZone = .16
function stick(x = 0, y = 0) {
  const magnitude = Math.hypot(x, y)
  if (!Number.isFinite(magnitude) || magnitude <= deadZone) return { x: 0, y: 0 }
  const scale = (Math.min(1, magnitude) - deadZone) / ((1 - deadZone) * magnitude)
  return { x: x * scale, y: y * scale }
}

function connectedPads() {
  // Embedded contexts may expose the API but deny its use.
  try { return globalThis.navigator?.getGamepads?.() ?? [] }
  catch { return [] }
}

export class GamepadPoller {
  private previous = 0
  private device = ''
  private pad?: Gamepad
  rumbleEnabled = true

  rumble(weak: number, strong: number, durationMs: number): boolean {
    if (!this.rumbleEnabled) return false
    try {
      const actuator = this.pad?.vibrationActuator
      if (this.pad?.connected === false || !actuator?.playEffect) return false
      const effect = actuator.playEffect('dual-rumble', {
        startDelay: 0, duration: Math.min(180, Math.max(15, durationMs)),
        weakMagnitude: Math.min(1, Math.max(0, weak)), strongMagnitude: Math.min(1, Math.max(0, strong)),
      })
      // A device can disconnect after poll(), even after accepting the effect.
      effect?.catch(() => {})
      return true
    } catch { return false }
  }

  reset() {
    this.previous = 0
    this.device = ''
    this.pad = undefined
  }

  /** Poll once per input tick, in seconds. Look deltas are ready for CameraRig.rotate. */
  poll(dt = 1 / 60, pads: readonly (Gamepad | null)[] = connectedPads()) {
    const pad = pads.find(p => p && p.connected !== false)
    const device = pad ? pad.index + ':' + pad.id : ''
    if (device !== this.device) this.reset()
    this.device = device
    this.pad = pad ?? undefined
    let down = 0
    for (let i = 0; i < 16; i++) {
      const button = pad?.buttons[i]
      if (button?.pressed || (button?.value ?? 0) >= .5) down |= 1 << i
    }
    const held = (i: number) => !!(down & (1 << i))
    const rising = down & ~this.previous
    const pressed = (i: number) => !!(rising & (1 << i))
    this.previous = down
    const axes = pad?.axes ?? []
    const move = stick(axes[0], axes[1]), look = stick(axes[2], axes[3])
    const trigger = (index: number) => {
      const button = pad?.buttons[index]
      return button?.value || (button?.pressed ? 1 : 0)
    }
    const seconds = Number.isFinite(dt) ? Math.max(0, Math.min(.1, dt)) : 0
    return {
      connected: !!pad,
      axes, leftTrigger: trigger(6), rightTrigger: trigger(7),
      leftBumper: held(4), rightBumper: held(5),
      // Back is contextual: retry in a trial, journal while exploring.
      retryPressed: pressed(8),
      shutterPressed: pressed(0) || pressed(2), posePressed: pressed(3), exitPressed: pressed(1),
      forward: move.y ? -move.y : 0, right: move.x,
      lookDx: look.x * 2.25 * seconds, lookDy: look.y * 1.42 * seconds,
      // RB sprints. LT pulls up and RT dives. A holds the glide between taps.
      run: held(5), dive: held(7), pull: held(6), jump: held(0), jumpPressed: pressed(0),
      interactPressed: pressed(2), flutePressed: pressed(3), fishPressed: pressed(1),
      recenterPressed: pressed(11), photoPressed: pressed(10), journalPressed: pressed(8),
      menuPressed: pressed(9), stylePressed: pressed(4), framePressed: pressed(5),
      dpadLeft: pressed(14), dpadRight: pressed(15), dpadUp: pressed(12), dpadDown: pressed(13),
    }
  }
}

export type GamepadFrame = ReturnType<GamepadPoller['poll']>
export type GamepadInput = GamepadFrame
