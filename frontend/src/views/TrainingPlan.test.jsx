// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api.js'
import TrainingPlan from './TrainingPlan.jsx'
import { DEF, useStore } from '../store/useStore.js'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root

function type(input, value) {
  act(() => {
    Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-02T12:00:00Z') })
  useStore.setState({ S: structuredClone(DEF), user: null })
  api.mockReset()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<MemoryRouter><TrainingPlan /></MemoryRouter>))
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

describe('running plan screen', () => {
  it('creates a plan from the selected baseline and shows the upcoming schedule', () => {
    type(host.querySelector('input[type="number"]'), '20')
    act(() => [...host.querySelectorAll('button')].find(button => button.textContent.includes('Build plan')).click())

    const plan = useStore.getState().S.endurancePlan
    expect(plan).toMatchObject({ goal: '5k', baselineWeeklyKm: 20, daysPerWeek: 3 })
    expect(plan.sessions).toHaveLength(36)
    expect(host.textContent).toContain('Plan overview')
    expect(host.textContent).toContain('Sessions')
    expect(host.textContent).toContain('Easy run')
    expect(host.textContent).toContain('Workout details')
    expect(host.textContent).toContain('Export FIT workout')
  })

  it('exports a visible planned session as a FIT workout file', () => {
    type(host.querySelector('input[type="number"]'), '20')
    act(() => [...host.querySelectorAll('button')].find(button => button.textContent.includes('Build plan')).click())

    const previous = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const createObjectURL = vi.fn(() => 'blob:workout')
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL })
    try {
      act(() => [...host.querySelectorAll('button')].find(button => button.textContent.includes('Export FIT workout')).click())
      expect(createObjectURL).toHaveBeenCalledOnce()
      expect(createObjectURL.mock.calls[0][0].type).toBe('application/vnd.ant.fit')
    } finally {
      if (previous) Object.defineProperty(URL, 'createObjectURL', previous)
      else delete URL.createObjectURL
    }
  })

  it('shows validation errors and does not replace the saved plan for an invalid baseline', () => {
    type(host.querySelector('input[type="number"]'), '')
    act(() => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('positive weekly running distance')
    expect(useStore.getState().S.endurancePlan).toBeNull()
  })

  it('uses synced endurance activities for the recent running baseline', async () => {
    api.mockResolvedValue({
      activities: [{
        id: 'strava-run-1',
        source: 'strava',
        sport: 'run',
        startedAt: '2026-03-01T08:00:00.000Z',
        durationSeconds: 2_700,
        distanceMeters: 10_000
      }]
    })
    await act(async () => {
      useStore.setState({ user: { id: 'user-1' } })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(api).toHaveBeenCalledWith('/api/endurance/activities?limit=100&offset=0')
    expect(host.textContent).toContain('Your recent average is 2.5 km per week')
  })
})
