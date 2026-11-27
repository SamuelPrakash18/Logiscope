export type VehicleStatus = 'Active' | 'Idle' | 'Inactive'
export type Severity = 'Critical' | 'High' | 'Medium' | 'Informational'
export type AlertStatus = 'Open' | 'Acknowledged' | 'Resolved'
export type ZoneCategory = 'Warehouse' | 'Delivery' | 'Restricted' | 'Temporary' | 'Other'

export interface Coordinates {
  lat: number
  lng: number
}

export interface Vehicle {
  id: string
  type?: string
  status: VehicleStatus
  locationName?: string
  coordinates?: Coordinates
  lastUpdate?: string
  currentZone?: string
  activeAlerts: number
  speedKph?: number
  gpsAccuracyMeters?: number
  stale?: boolean
  heading?: number
}

export interface Telemetry {
  vehicleId: string
  recordedAt: string
  coordinates?: Coordinates
  speedKph?: number
  ignition?: boolean
  gpsAccuracyMeters?: number
}

export interface Zone {
  id: string
  name: string
  description?: string
  category: ZoneCategory
  center: Coordinates
  geometry?: 'circle' | 'polygon'
  radiusMeters?: number
  boundary?: Coordinates[]
  severity?: Severity
  operatingHours?: string
}

export interface Alert {
  id: string
  title: string
  vehicleId: string
  category: string
  severity: Severity
  location?: string
  generatedAt: string
  status: AlertStatus
  explanation: string
  triggerConditions: string[]
  recommendedAction?: string
  riskScore?: number
  note?: string
  assignedTo?: string
}

export interface Incident {
  id: string
  vehicleId: string
  type: string
  severity: Severity
  createdAt: string
  correlatedEvents: number
  assignedTo?: string
  status: 'Investigating' | 'Open' | 'Resolved'
  summary: string
  notes?: string
}

export interface RouteRecord {
  id: string
  vehicleId: string
  origin: string
  destination: string
  status: string
  eta?: string
  deviationMeters?: number
  plannedPath?: Coordinates[]
  actualPath?: Coordinates[]
}

export interface Delivery {
  id: string
  routeId: string
  status: string
  eta?: string
}

export interface DashboardMetrics {
  totalVehicles: number
  activeVehicles: number
  inactiveVehicles: number
  activeExceptions: number
  criticalAlerts: number
  activeDeliveries?: number
}

export interface SystemHealth {
  backendConnected: boolean
  condenseConnected: boolean
  pipelineStatus: 'not-connected' | 'healthy' | 'degraded'
  lastProcessedEvent?: string
  eventsProcessed?: number
  invalidEvents?: number
  alertsGenerated?: number
  latencyMs?: number
}

export interface FeatureCapabilities {
  gpsAvailable: boolean
  speedAvailable: boolean
  ignitionAvailable: boolean
  routeAvailable: boolean
  scheduleAvailable: boolean
  gpsAccuracyAvailable: boolean
  deliveryDataAvailable: boolean
  engineDataAvailable: boolean
}
