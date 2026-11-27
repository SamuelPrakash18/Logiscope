import type {
  Alert,
  DashboardMetrics,
  FeatureCapabilities,
  Incident,
  SystemHealth,
  Vehicle,
  Zone,
} from '../types/models'

export const demoCapabilities: FeatureCapabilities = {
  gpsAvailable: true,
  speedAvailable: true,
  ignitionAvailable: false,
  routeAvailable: false,
  scheduleAvailable: false,
  gpsAccuracyAvailable: true,
  deliveryDataAvailable: false,
  engineDataAvailable: false,
}

export const demoVehicles: Vehicle[] = [
  { id: 'TRK-2048', type: 'Heavy truck', status: 'Active', locationName: 'Outer Ring Road', coordinates: { lat: 12.9719, lng: 77.6412 }, lastUpdate: '2026-11-27T16:27:00Z', currentZone: 'North distribution hub', activeAlerts: 2, speedKph: 64, gpsAccuracyMeters: 8, heading: 84 },
  { id: 'VAN-1082', type: 'Delivery van', status: 'Active', locationName: 'Indiranagar, Bengaluru', coordinates: { lat: 12.9784, lng: 77.6408 }, lastUpdate: '2026-11-27T16:26:00Z', currentZone: 'East delivery zone', activeAlerts: 1, speedKph: 32, gpsAccuracyMeters: 12, heading: 190 },
  { id: 'TRK-1916', type: 'Heavy truck', status: 'Idle', locationName: 'Whitefield service road', coordinates: { lat: 12.9698, lng: 77.75 }, lastUpdate: '2026-11-27T16:25:00Z', currentZone: 'East delivery zone', activeAlerts: 1, speedKph: 0, gpsAccuracyMeters: 14 },
  { id: 'VAN-0974', type: 'Delivery van', status: 'Active', locationName: 'MG Road, Bengaluru', coordinates: { lat: 12.9757, lng: 77.6052 }, lastUpdate: '2026-11-27T16:24:00Z', currentZone: 'Central delivery zone', activeAlerts: 0, speedKph: 27, gpsAccuracyMeters: 9, heading: 215 },
  { id: 'TRK-2210', type: 'Heavy truck', status: 'Inactive', locationName: 'North distribution hub', coordinates: { lat: 13.0358, lng: 77.597 }, lastUpdate: '2026-11-27T12:06:00Z', currentZone: 'North distribution hub', activeAlerts: 0, stale: true, gpsAccuracyMeters: 87 },
  { id: 'VAN-1031', type: 'Delivery van', status: 'Active', locationName: 'Koramangala, Bengaluru', coordinates: { lat: 12.9352, lng: 77.6245 }, lastUpdate: '2026-11-27T16:22:00Z', currentZone: 'South delivery zone', activeAlerts: 1, speedKph: 41, gpsAccuracyMeters: 11, heading: 350 },
  { id: 'TRK-1873', type: 'Heavy truck', status: 'Active', locationName: 'Electronic City flyover', coordinates: { lat: 12.8399, lng: 77.677 }, lastUpdate: '2026-11-27T16:20:00Z', currentZone: 'South delivery zone', activeAlerts: 0, speedKph: 56, gpsAccuracyMeters: 10, heading: 142 },
  { id: 'VAN-1106', type: 'Delivery van', status: 'Inactive', locationName: 'Central depot', coordinates: { lat: 12.9538, lng: 77.598 }, lastUpdate: '2026-11-27T09:32:00Z', currentZone: 'Central depot', activeAlerts: 0, stale: true, gpsAccuracyMeters: 120 },
]

export const demoZones: Zone[] = [
  { id: 'Z-001', name: 'North distribution hub', category: 'Warehouse', center: { lat: 13.0358, lng: 77.597 }, radiusMeters: 500, description: 'Primary north-side cross-dock and staging area', operatingHours: '24 hours' },
  { id: 'Z-002', name: 'East delivery zone', category: 'Delivery', center: { lat: 12.9784, lng: 77.6908 }, radiusMeters: 1400, description: 'East Bengaluru service area' },
  { id: 'Z-003', name: 'Central delivery zone', category: 'Delivery', center: { lat: 12.9757, lng: 77.6052 }, radiusMeters: 1200, description: 'Central business district delivery area' },
  { id: 'Z-004', name: 'Airport restricted perimeter', category: 'Restricted', center: { lat: 13.1986, lng: 77.7066 }, radiusMeters: 900, severity: 'High', description: 'Restricted access perimeter' },
  { id: 'Z-005', name: 'South delivery zone', category: 'Delivery', center: { lat: 12.88, lng: 77.65 }, radiusMeters: 1800, description: 'South Bengaluru delivery area' },
]

export const demoAlerts: Alert[] = [
  { id: 'ALT-4281', title: 'Unexpected stop duration', vehicleId: 'TRK-2048', category: 'Prolonged stop', severity: 'Critical', location: 'Outer Ring Road', generatedAt: '2026-11-27T16:18:00Z', status: 'Open', explanation: 'Vehicle remained stationary for 38 minutes outside a known rest area. This is above the 20-minute operating threshold.', triggerConditions: ['Speed below 2 km/h for 38 min', 'Outside approved rest zone', 'Ignition data unavailable'], recommendedAction: 'Contact the driver and confirm the vehicle is safe.', riskScore: 92 },
  { id: 'ALT-4280', title: 'Route deviation detected', vehicleId: 'VAN-1082', category: 'Geofence exit', severity: 'High', location: 'Indiranagar, Bengaluru', generatedAt: '2026-11-27T16:11:00Z', status: 'Open', explanation: 'Vehicle exited its assigned delivery area by approximately 1.4 km.', triggerConditions: ['Exited East delivery zone', 'Deviation sustained for 6 min'], recommendedAction: 'Verify the stop with dispatch.', riskScore: 78 },
  { id: 'ALT-4278', title: 'GPS signal quality reduced', vehicleId: 'TRK-1916', category: 'GPS reliability', severity: 'Medium', location: 'Whitefield service road', generatedAt: '2026-11-27T15:52:00Z', status: 'Acknowledged', explanation: 'Reported GPS accuracy has remained above 50 m for three consecutive updates.', triggerConditions: ['GPS accuracy: 61 m', '3 consecutive low-confidence readings'], recommendedAction: 'Monitor for recovery before dispatching.', riskScore: 46 },
  { id: 'ALT-4276', title: 'Unscheduled zone entry', vehicleId: 'VAN-1031', category: 'Zone entry', severity: 'Medium', location: 'Koramangala, Bengaluru', generatedAt: '2026-11-27T15:36:00Z', status: 'Open', explanation: 'Vehicle entered a temporary zone outside its assigned window.', triggerConditions: ['Temporary zone entry at 15:36', 'Outside configured operating hours'], recommendedAction: 'Confirm the delivery schedule with the operator.', riskScore: 54 },
  { id: 'ALT-4272', title: 'Vehicle telemetry is stale', vehicleId: 'TRK-2210', category: 'Telemetry freshness', severity: 'Informational', location: 'North distribution hub', generatedAt: '2026-11-27T14:46:00Z', status: 'Acknowledged', explanation: 'No telemetry has been received from this vehicle for more than four hours.', triggerConditions: ['Last update 4 h 21 min ago', 'GPS position may no longer be current'], recommendedAction: 'Check the device connection at the next service window.', riskScore: 20 },
  { id: 'ALT-4268', title: 'Restricted area approach', vehicleId: 'TRK-1873', category: 'Restricted zone', severity: 'High', location: 'Electronic City flyover', generatedAt: '2026-11-27T14:22:00Z', status: 'Resolved', explanation: 'Vehicle briefly approached the restricted perimeter before returning to its permitted corridor.', triggerConditions: ['Entered 250 m approach boundary', 'Exited approach boundary after 2 min'], recommendedAction: 'No further action required.', riskScore: 68 },
]

export const demoIncidents: Incident[] = [
  { id: 'INC-0094', vehicleId: 'TRK-2048', type: 'Prolonged stop', severity: 'Critical', createdAt: '2026-11-27T16:18:00Z', correlatedEvents: 4, assignedTo: 'A. Nair', status: 'Investigating', summary: 'Stationary stop outside a recognised rest area with a critical duration threshold exceeded.' },
  { id: 'INC-0093', vehicleId: 'VAN-1082', type: 'Route deviation', severity: 'High', createdAt: '2026-11-27T16:11:00Z', correlatedEvents: 3, assignedTo: 'R. Shah', status: 'Open', summary: 'Vehicle operating beyond its assigned delivery boundary.' },
  { id: 'INC-0091', vehicleId: 'VAN-1031', type: 'Zone schedule exception', severity: 'Medium', createdAt: '2026-11-27T15:36:00Z', correlatedEvents: 2, status: 'Open', summary: 'Unscheduled entry into a temporary delivery zone.' },
]

export const demoMetrics: DashboardMetrics = {
  totalVehicles: demoVehicles.length,
  activeVehicles: demoVehicles.filter((vehicle) => vehicle.status === 'Active').length,
  inactiveVehicles: demoVehicles.filter((vehicle) => vehicle.status === 'Inactive').length,
  activeExceptions: demoAlerts.filter((alert) => alert.status === 'Open').length,
  criticalAlerts: demoAlerts.filter((alert) => alert.severity === 'Critical' && alert.status === 'Open').length,
}

export const activitySeries = [
  { time: '08:00', active: 42, alerts: 4 },
  { time: '10:00', active: 51, alerts: 7 },
  { time: '12:00', active: 47, alerts: 5 },
  { time: '14:00', active: 58, alerts: 9 },
  { time: '16:00', active: 53, alerts: 6 },
  { time: '18:00', active: 48, alerts: 3 },
]

export const weeklyActivitySeries = [
  { time: 'Mon', active: 38, alerts: 4 },
  { time: 'Tue', active: 45, alerts: 6 },
  { time: 'Wed', active: 42, alerts: 5 },
  { time: 'Thu', active: 51, alerts: 8 },
  { time: 'Fri', active: 48, alerts: 6 },
  { time: 'Sat', active: 34, alerts: 3 },
  { time: 'Sun', active: 29, alerts: 2 },
]

export const monthlyActivitySeries = [
  { time: 'Wk 1', active: 41, alerts: 5 },
  { time: 'Wk 2', active: 46, alerts: 7 },
  { time: 'Wk 3', active: 43, alerts: 4 },
  { time: 'Wk 4', active: 52, alerts: 8 },
]

export const severitySeries = [
  { name: 'Critical', value: 1, color: '#dc2626' },
  { name: 'High', value: 2, color: '#f59e0b' },
  { name: 'Medium', value: 2, color: '#eab308' },
  { name: 'Info', value: 1, color: '#3b82f6' },
]

export const demoSystemHealth: SystemHealth = {
  backendConnected: false,
  condenseConnected: false,
  pipelineStatus: 'not-connected',
}
