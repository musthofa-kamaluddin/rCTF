export interface GalaxyEvent {
  id: number
  type: 'solve' | 'wrong'
  timestamp: number
  teamId: string
  teamName: string
  challengeId: string
  challengeName: string
  category: string
  points: number
  firstBlood: boolean
}

type GalaxyListener = (event: GalaxyEvent) => void

const MAX_BUFFER = 60
let nextEventId = 1
const recentEvents: GalaxyEvent[] = []
const listeners = new Set<GalaxyListener>()

export const emitGalaxyEvent = (
  payload: Omit<GalaxyEvent, 'id' | 'timestamp'>
): GalaxyEvent => {
  const event: GalaxyEvent = {
    ...payload,
    id: nextEventId++,
    timestamp: Date.now(),
  }
  recentEvents.push(event)
  if (recentEvents.length > MAX_BUFFER) {
    recentEvents.shift()
  }
  for (const listener of listeners) {
    try {
      listener(event)
    } catch {
      // ignore closed listener
    }
  }
  return event
}

export const getGalaxyEventsSince = (sinceId: number): GalaxyEvent[] => {
  if (sinceId <= 0) return []
  return recentEvents.filter(e => e.id > sinceId)
}

export const getLatestGalaxyEventId = (): number =>
  recentEvents.length > 0 ? recentEvents[recentEvents.length - 1]!.id : 0

export const subscribeGalaxyEvents = (
  listener: GalaxyListener
): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
