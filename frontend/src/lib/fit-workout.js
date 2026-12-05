import { encodeFit, fitTime, MSG, SPORT, SUB_SPORT } from './fit-export.js'
import { workoutStepsForSession } from './endurance-plan.js'

const INTENSITY = { active: 0, rest: 1, warmup: 2, cooldown: 3, recovery: 4, interval: 5, other: 6 }
const fail = message => { throw new Error(message) }

function serialOf(session) {
  const value = String(session.id || session.date || 'openultra')
  let hash = 2166136261
  for (let index = 0; index < value.length; index++) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619) >>> 0
  return hash || 1
}

export function runningWorkoutFit(session, { createdAt = Date.now() } = {}) {
  const date = Date.parse(`${session?.date || ''}T00:00:00Z`)
  if (!Number.isFinite(createdAt)) fail('This workout has an invalid creation time.')
  const distanceMeters = Number(session?.distanceKm) * 1000
  if (!Number.isFinite(date) || !Number.isFinite(distanceMeters) || distanceMeters < 100 || distanceMeters > 100_000) {
    fail('This planned run cannot be exported.')
  }
  const steps = workoutStepsForSession(session)
  if (!steps.length || steps.length > 100 || steps.some(step =>
    !Number.isInteger(step.distanceMeters) || step.distanceMeters < 1 ||
    !Number.isInteger(INTENSITY[step.intensity])
  )) fail('This planned run has invalid workout steps.')
  const name = `${session.phase || 'Run'} ${session.type || 'run'}`.slice(0, 30)
  const messages = [
    { global: MSG.fileId, fields: [
      [0, 'enum', 5], [1, 'uint16', 255], [2, 'uint16', 0],
      [3, 'uint32z', serialOf(session)], [4, 'uint32', fitTime(createdAt)]
    ] },
    { global: MSG.fileCreator, fields: [[0, 'uint16', 104]] },
    { global: MSG.workout, fields: [
      [4, 'enum', SPORT.running],
      [5, 'uint32', 1 | 512],
      [6, 'uint16', steps.length],
      [8, 'string', name, 32],
      [11, 'enum', SUB_SPORT.generic]
    ] }
  ]
  steps.forEach((step, index) => {
    messages.push({ global: MSG.workoutStep, fields: [
      [254, 'uint16', index],
      [0, 'string', step.name, 32],
      [1, 'enum', 1],
      [2, 'uint32', step.distanceMeters * 100],
      [3, 'enum', 2],
      [7, 'enum', INTENSITY[step.intensity]],
      [8, 'string', step.guidance || '', 64]
    ] })
  })
  return encodeFit(messages)
}

export function runningWorkoutFileName(session) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(session?.date || '') ? session.date : 'run'
  const type = String(session?.type || 'workout').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `openultra-${day}-${type || 'workout'}.fit`
}
