import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import BrandLogo from './BrandLogo.jsx'

describe('openUltra wordmark', () => {
  it('uses the fork name instead of the upstream name', () => {
    const markup = renderToStaticMarkup(<BrandLogo />)
    expect(markup).toContain('>open</span><span class="brand-lockup-ultra">Ultra</span>')
    expect(markup).not.toContain('Gym')
  })
})
