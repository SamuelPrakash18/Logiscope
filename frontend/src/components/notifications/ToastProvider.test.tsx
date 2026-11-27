import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider, useToast } from './ToastProvider'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function ToastActions() {
  const toast = useToast()
  return (
    <div>
      <button onClick={() => toast.success('Saved', 'Vehicle settings were updated.')}>Success</button>
      <button onClick={() => toast.error('Network error', 'The request could not be completed.')}>Error</button>
      <button onClick={() => toast.configure({ routineEnabled: false })}>Disable routine notifications</button>
      <button onClick={() => {
        for (let index = 0; index < 6; index += 1) toast.info(`Notice ${index}`, 'Queued notification.')
      }}>Queue</button>
    </div>
  )
}

describe('ToastProvider', () => {
  it('renders category content and supports immediate dismissal', () => {
    render(<ToastProvider><ToastActions /></ToastProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Success' }))
    expect(screen.getByRole('status')).toHaveTextContent('Saved')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Saved' }))
    expect(screen.queryByText('Vehicle settings were updated.')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Error' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Network error')
  })

  it('shows at most four notifications and queues the rest', () => {
    render(<ToastProvider><ToastActions /></ToastProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Queue' }))
    expect(screen.getAllByRole('status')).toHaveLength(4)
    expect(screen.getByText('Notice 5')).toBeInTheDocument()
    expect(screen.queryByText('Notice 1')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Notice 5' }))
    expect(screen.getByText('Notice 1')).toBeInTheDocument()
  })

  it('automatically dismisses after the default lifetime', () => {
    vi.useFakeTimers()
    render(<ToastProvider><ToastActions /></ToastProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Success' }))
    expect(screen.getByText('Saved')).toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(6100) })
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()
    vi.useRealTimers()
  })

  it('pauses its own countdown while hovered and resumes with remaining time', () => {
    vi.useFakeTimers()
    render(<ToastProvider><ToastActions /></ToastProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Success' }))
    const toast = screen.getByRole('status')
    act(() => { vi.advanceTimersByTime(3000) })
    fireEvent.mouseEnter(toast)
    act(() => { vi.advanceTimersByTime(7000) })
    expect(screen.getByText('Saved')).toBeInTheDocument()
    fireEvent.mouseLeave(toast)
    act(() => { vi.advanceTimersByTime(3100) })
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()
  })

  it('keeps critical feedback available when routine toasts are disabled', () => {
    render(<ToastProvider><ToastActions /></ToastProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Disable routine notifications' }))
    fireEvent.click(screen.getByRole('button', { name: 'Success' }))
    fireEvent.click(screen.getByRole('button', { name: 'Error' }))
    expect(screen.queryByText('Vehicle settings were updated.')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Network error')
  })

  it('deduplicates repeated API query failures', () => {
    render(<ToastProvider><ToastActions /></ToastProvider>)
    const failure = new CustomEvent('logiscope:query-error', { detail: { key: 'alerts', message: 'Service unavailable.' } })
    act(() => {
      window.dispatchEvent(failure)
      window.dispatchEvent(new CustomEvent('logiscope:query-error', { detail: { key: 'alerts', message: 'Service unavailable.' } }))
    })
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })
})
