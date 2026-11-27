import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import App from './App'
import { ToastProvider } from './components/notifications/ToastProvider'

afterEach(cleanup)

function renderAt(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}><App /></MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
}

describe('application routes', () => {
  it('removes the global search and lets the desktop sidebar collapse', () => {
    renderAt('/routes')
    expect(screen.queryByRole('textbox', { name: 'Search vehicles' })).not.toBeInTheDocument()
    const sidebar = screen.getByRole('complementary')
    expect(within(sidebar).getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument()
    expect(within(screen.getByRole('banner')).queryByRole('button', { name: 'Collapse sidebar' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('link', { name: 'Dashboard' })).toBeInTheDocument()
  })

  it('opens and closes the navigation drawer on narrow screens', () => {
    const previousWidth = window.innerWidth
    window.innerWidth = 390
    renderAt('/routes')
    fireEvent(window, new Event('resize'))
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
    expect(screen.getByRole('button', { name: 'Close navigation' })).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Close navigation' }))
    expect(screen.getByRole('button', { name: 'Open navigation' })).toHaveAttribute('aria-expanded', 'false')
    window.innerWidth = previousWidth
    fireEvent(window, new Event('resize'))
  })

  it('keeps fullscreen and zoom controls together on the map', async () => {
    renderAt('/map')
    expect(await screen.findByRole('button', { name: 'View map fullscreen' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fit visible vehicles' })).toBeInTheDocument()
  })

  it('uses plain status indicators and a blue edit action in fleet tables', async () => {
    const { container: vehicleContainer } = renderAt('/vehicles')
    expect((await screen.findAllByRole('button', { name: /TRK-/ })).length).toBeGreaterThan(0)
    expect(vehicleContainer.querySelector('.vehicles-table-panel .status-plain')).toBeInTheDocument()
    expect(vehicleContainer.querySelector('.vehicles-table-panel .alert-count')).toBeInTheDocument()

    cleanup()
    const { container: zoneContainer } = renderAt('/geofences')
    expect((await screen.findAllByRole('button', { name: /Edit / })).length).toBeGreaterThan(0)
    expect(zoneContainer.querySelector('.geofences-table-panel .status-zone-delivery.status-plain')).toBeInTheDocument()
    expect(zoneContainer.querySelector('.edit-action')).toBeInTheDocument()
  })

  it('uses plain severity and status indicators in alerts and incidents', async () => {
    const { container: alertContainer } = renderAt('/alerts')
    expect(await screen.findByRole('tab', { name: /All alerts/ })).toBeInTheDocument()
    expect(await screen.findByText('Unexpected stop duration')).toBeInTheDocument()
    expect(alertContainer.querySelector('.alerts-table-panel .status-critical.status-plain')).toBeInTheDocument()

    cleanup()
    const { container: incidentContainer } = renderAt('/incidents')
    expect((await screen.findAllByRole('button', { name: /INC-/ })).length).toBeGreaterThan(0)
    expect(incidentContainer.querySelector('.incidents-table-panel .status-plain')).toBeInTheDocument()
  })

  it('shows login validation inline and lets the user enter demo mode', async () => {
    renderAt('/login')
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('Enter a valid work email address.')).toBeInTheDocument()
    expect(screen.getByText('Password must be at least 8 characters.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Explore demo workspace' }))
    expect(await screen.findByRole('heading', { name: 'Fleet command centre' })).toBeInTheDocument()
  })

  it('shows a real unavailable state for routes without connected data', () => {
    renderAt('/routes')
    expect(screen.getByRole('heading', { name: 'Route data isn’t connected yet' })).toBeInTheDocument()
    expect(screen.getByText(/no verified route or delivery feed/i)).toBeInTheDocument()
  })

  it('validates zone creation inline rather than using a toast', async () => {
    renderAt('/geofences')
    fireEvent.click(await screen.findByRole('button', { name: 'Create zone' }))
    const dialog = await screen.findByRole('dialog', { name: 'Create a geofence' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create zone' }))
    expect(await within(dialog).findByText('Enter a zone name.')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
