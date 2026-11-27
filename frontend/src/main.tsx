import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider, QueryCache } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { ToastProvider } from './components/notifications/ToastProvider'
import { dataMode } from './services/api/client'
import './app.css'
import 'leaflet/dist/leaflet.css'

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      window.dispatchEvent(new CustomEvent('logiscope:query-error', {
        detail: { key: query.queryHash, message: error instanceof Error ? error.message : 'The service request failed.' },
      }))
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
      refetchInterval: dataMode === 'api' ? 30_000 : false,
      refetchIntervalInBackground: false,
    },
  },
})

ReactDOM.createRoot(document.getElementById('app')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  </React.StrictMode>,
)
