// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api.js'
import { DEF, useStore } from '../store/useStore.js'
import Activities from './Activities.jsx'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
const summary = { days: 90, totals: { activities: 0, durationSeconds: 0, distanceMeters: 0 }, bySport: [], weekly: [] }

beforeEach(() => {
  vi.clearAllMocks()
  useStore.setState({
    S: structuredClone(DEF),
    user: { id: 'user-1' },
    config: { integrations: { providers: ['strava'] } }
  })
  api.mockImplementation(path => {
    if (path === '/api/endurance/activities?limit=100') return Promise.resolve({ activities: [] })
    if (path === '/api/endurance/summary?days=90') return Promise.resolve(summary)
    if (path === '/api/endurance/strava/import') return Promise.resolve({ imported: 2, created: 2, updated: 0, hasMore: true, nextBefore: 1_700_000_000 })
    throw new Error(`Unexpected API request: ${path}`)
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<MemoryRouter><Activities /></MemoryRouter>))
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('Activities Strava import', () => {
  it('offers FIT alongside GPX and TCX activity files', async () => {
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(host.querySelector('input[type="file"]')?.accept).toContain('.fit')
    expect(host.querySelector('input[type="file"]')?.accept).toContain('.tcx')
    expect(host.querySelector('input[type="file"]')?.accept).toContain('.gpx')
  })

  it('imports recent activities, reports the result, and offers the next page', async () => {
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    const button = [...host.querySelectorAll('button')].find(item => item.textContent.trim() === 'Import from Strava')
    expect(button).toBeTruthy()
    await act(async () => { button.click(); await Promise.resolve(); await Promise.resolve() })
    expect(api).toHaveBeenCalledWith('/api/endurance/strava/import', {
      method: 'POST',
      body: JSON.stringify({ days: 90 })
    })
    expect(host.textContent).toContain('Imported 2 Strava activities. Import again for older activities.')
    expect([...host.querySelectorAll('button')].some(item => item.textContent.trim() === 'Import older activities')).toBe(true)
  })

  it('saves perceived effort for a synced activity in the profile state', async () => {
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    api.mockImplementation(path => {
      if (path === '/api/endurance/activities?limit=100') return Promise.resolve({
        activities: [{
          id: 'run-1', source: 'strava', sport: 'run', name: 'Morning run',
          startedAt: '2026-03-01T08:00:00.000Z', durationSeconds: 600, distanceMeters: 2_000,
          track: [], analysis: {
            splits: [], bestEfforts: [],
            laps: [{ number: 1, durationSeconds: 600, distanceMeters: 2_000, paceSecondsPerKm: 300 }]
          }
        }]
      })
      if (path === '/api/endurance/summary?days=90') return Promise.resolve(summary)
      throw new Error(`Unexpected API request: ${path}`)
    })
    const refresh = host.querySelector('button[aria-label="Refresh"]')
    await act(async () => { refresh.click(); await Promise.resolve(); await Promise.resolve() })
    const select = host.querySelector('[data-endurance-activity="run-1"] select')
    expect(select).toBeTruthy()
    expect(host.querySelector('[data-endurance-activity="run-1"] details')?.textContent).toContain('Lap 1')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, '8')
      select.dispatchEvent(new Event('change', { bubbles: true }))
      await Promise.resolve()
    })
    expect(useStore.getState().S.activities['ultra:run-1'].perceivedExertion).toBe(8)
  })
})
