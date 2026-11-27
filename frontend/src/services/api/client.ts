import axios from 'axios'
import { demoAlerts, demoIncidents, demoSystemHealth, demoVehicles, demoZones } from '../../mocks/data'
import type { Alert, Delivery, Incident, RouteRecord, SystemHealth, Vehicle, Zone } from '../../types/models'

export const dataMode = import.meta.env.VITE_DATA_MODE === 'api' ? 'api' : 'mock'

export const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL ?? 'https://your-backend-url.example',
  timeout: 12_000,
  headers: { 'Content-Type': 'application/json' },
})

const mockState = {
  zones: demoZones.map((zone) => ({ ...zone })),
  alerts: demoAlerts.map((alert) => ({ ...alert, triggerConditions: [...alert.triggerConditions] })),
  incidents: demoIncidents.map((incident) => ({ ...incident })),
}
let nextMockZoneId = 100

export class ApiError extends Error {
  readonly status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

const request = async <T>(operation: () => Promise<T>): Promise<T> => {
  try {
    return await operation()
  } catch (error) {
    if (axios.isAxiosError(error)) {
      throw new ApiError(error.response?.data?.message ?? error.message, error.response?.status)
    }
    throw error
  }
}

export const fleetApi = {
  async vehicles(): Promise<Vehicle[]> {
    if (dataMode === 'mock') return [...demoVehicles]
    return request(async () => (await apiClient.get<Vehicle[]>('/vehicles')).data)
  },
  async zones(): Promise<Zone[]> {
    if (dataMode === 'mock') return mockState.zones.map((zone) => ({ ...zone }))
    return request(async () => (await apiClient.get<Zone[]>('/zones')).data)
  },
  async alerts(): Promise<Alert[]> {
    if (dataMode === 'mock') return mockState.alerts.map((alert) => ({ ...alert, triggerConditions: [...alert.triggerConditions] }))
    return request(async () => (await apiClient.get<Alert[]>('/alerts')).data)
  },
  async incidents(): Promise<Incident[]> {
    if (dataMode === 'mock') return mockState.incidents.map((incident) => ({ ...incident }))
    return request(async () => (await apiClient.get<Incident[]>('/incidents')).data)
  },
  async routes(): Promise<RouteRecord[]> {
    if (dataMode === 'mock') return []
    return request(async () => (await apiClient.get<RouteRecord[]>('/routes')).data)
  },
  async deliveries(): Promise<Delivery[]> {
    if (dataMode === 'mock') return []
    return request(async () => (await apiClient.get<Delivery[]>('/deliveries')).data)
  },
  async systemHealth(): Promise<SystemHealth> {
    if (dataMode === 'mock') return demoSystemHealth
    return request(async () => (await apiClient.get<SystemHealth>('/health')).data)
  },
  async acknowledgeAlert(id: string): Promise<void> {
    if (dataMode === 'mock') {
      const alert = mockState.alerts.find((item) => item.id === id)
      if (!alert) throw new ApiError(`Alert ${id} was not found.`)
      alert.status = 'Acknowledged'
      return
    }
    await request(async () => { await apiClient.post(`/alerts/${id}/acknowledge`) })
  },
  async resolveAlert(id: string): Promise<void> {
    if (dataMode === 'mock') {
      const alert = mockState.alerts.find((item) => item.id === id)
      if (!alert) throw new ApiError(`Alert ${id} was not found.`)
      alert.status = 'Resolved'
      return
    }
    await request(async () => { await apiClient.post(`/alerts/${id}/resolve`) })
  },
  async updateAlert(id: string, patch: Pick<Alert, 'note' | 'assignedTo'>): Promise<Alert> {
    if (dataMode === 'mock') {
      const index = mockState.alerts.findIndex((item) => item.id === id)
      if (index < 0) throw new ApiError(`Alert ${id} was not found.`)
      mockState.alerts[index] = { ...mockState.alerts[index], ...patch }
      return { ...mockState.alerts[index] }
    }
    return request(async () => (await apiClient.patch<Alert>(`/alerts/${id}`, patch)).data)
  },
  async updateIncident(id: string, patch: Partial<Pick<Incident, 'assignedTo' | 'notes' | 'status'>>): Promise<Incident> {
    if (dataMode === 'mock') {
      const index = mockState.incidents.findIndex((item) => item.id === id)
      if (index < 0) throw new ApiError(`Incident ${id} was not found.`)
      mockState.incidents[index] = { ...mockState.incidents[index], ...patch }
      return { ...mockState.incidents[index] }
    }
    return request(async () => (await apiClient.patch<Incident>(`/incidents/${id}`, patch)).data)
  },
  async createZone(zone: Omit<Zone, 'id'>): Promise<Zone> {
    if (dataMode === 'mock') {
      const created = { ...zone, id: `Z-${nextMockZoneId++}` }
      mockState.zones.push(created)
      return created
    }
    return request(async () => (await apiClient.post<Zone>('/zones', zone)).data)
  },
  async updateZone(id: string, zone: Omit<Zone, 'id'>): Promise<Zone> {
    if (dataMode === 'mock') {
      const index = mockState.zones.findIndex((item) => item.id === id)
      if (index < 0) throw new ApiError(`Zone ${id} was not found.`)
      mockState.zones[index] = { ...zone, id }
      return mockState.zones[index]
    }
    return request(async () => (await apiClient.put<Zone>(`/zones/${id}`, zone)).data)
  },
  async deleteZone(id: string): Promise<void> {
    if (dataMode === 'mock') {
      const index = mockState.zones.findIndex((item) => item.id === id)
      if (index < 0) throw new ApiError(`Zone ${id} was not found.`)
      mockState.zones.splice(index, 1)
      return
    }
    await request(async () => { await apiClient.delete(`/zones/${id}`) })
  },
}

export const createTelemetrySocket = (url: string): WebSocket => {
  if (!url || !/^wss?:\/\//i.test(url)) throw new Error('Provide an explicit ws:// or wss:// telemetry URL before connecting.')
  return new WebSocket(url)
}
