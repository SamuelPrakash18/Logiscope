import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm, type SubmitHandler, type UseFormReturn } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import {
  Activity, AlertTriangle, ArrowDown, ArrowUp, Bell, Boxes, Check, ChevronDown, ChevronLeft,
  ChevronRight, CircleHelp, Clock3, Download, ExternalLink, Eye, EyeOff, Gauge,
  Globe2, Layers3, LogOut, Map as MapIcon, MapPin, Maximize2, Menu, Minimize2, MoreHorizontal, Plus, Search, ZoomIn, ZoomOut,
  Settings as SettingsIcon, ShieldAlert, Truck, WifiOff, X,
} from 'lucide-react'
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from 'recharts'
import { Circle, CircleMarker, MapContainer, Polygon, TileLayer, useMap, useMapEvents } from 'react-leaflet'
import { format, formatDistanceToNow, isValid, parseISO } from 'date-fns'
import { ConfirmDialog } from './components/dialogs/ConfirmDialog'
import { useToast } from './components/notifications/ToastProvider'
import { activitySeries, demoCapabilities, monthlyActivitySeries, severitySeries, weeklyActivitySeries } from './mocks/data'
import { dataMode, fleetApi } from './services/api/client'
import type { Alert, Incident, Vehicle, Zone } from './types/models'

const navigation = [
  { label: 'Dashboard', path: '/', icon: Gauge },
  { label: 'Live fleet map', path: '/map', icon: MapIcon },
  { label: 'Vehicles', path: '/vehicles', icon: Truck },
  { label: 'Geofences', path: '/geofences', icon: Layers3 },
  { label: 'Alert centre', path: '/alerts', icon: ShieldAlert },
  { label: 'Incidents', path: '/incidents', icon: Activity },
  { label: 'Routes & deliveries', path: '/routes', icon: Boxes },
  { label: 'Analytics', path: '/analytics', icon: Globe2 },
  { label: 'System health', path: '/health', icon: WifiOff },
  { label: 'Settings', path: '/settings', icon: SettingsIcon },
]

const sectionTitles: Record<string, string> = {
  '/': 'Fleet command centre',
  '/map': 'Live fleet map',
  '/vehicles': 'Vehicles',
  '/geofences': 'Geofence management',
  '/alerts': 'Alert centre',
  '/incidents': 'Incident management',
  '/routes': 'Routes & deliveries',
  '/analytics': 'Operational analytics',
  '/health': 'System health',
  '/settings': 'Settings',
}

function PageTitle({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="page-heading">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  )
}

function StatePanel({ kind, title, description, action }: { kind: 'loading' | 'error' | 'empty'; title: string; description: string; action?: ReactNode }) {
  return (
    <div className={`state-panel state-${kind}`}>
      {kind === 'loading' ? <div className="loading-spinner" /> : kind === 'error' ? <AlertTriangle size={25} /> : <CircleHelp size={25} />}
      <strong>{title}</strong>
      <p>{description}</p>
      {action}
    </div>
  )
}

function StatusPill({ children, tone, plain = false }: { children: ReactNode; tone?: string; plain?: boolean }) {
  const value = tone ?? String(children).toLowerCase().replaceAll(' ', '-')
  return <span className={`status-pill status-${value}${plain ? ' status-plain' : ''}`}>{children}</span>
}

function timeAgo(value?: string): string {
  if (!value) return 'Unavailable'
  const parsed = parseISO(value)
  return isValid(parsed) ? formatDistanceToNow(parsed, { addSuffix: true }) : 'Unavailable'
}

function vehicleUpdateLabel(vehicle: Vehicle): string {
  const age = timeAgo(vehicle.lastUpdate)
  return vehicle.stale ? `Stale GPS · ${age}` : age
}

function MetricCard({ label, value, note, icon: Icon, tone = 'teal' }: { label: string; value: string | number; note: string; icon: typeof Truck; tone?: string }) {
  return (
    <article className="metric-card">
      <div className={`metric-icon metric-${tone}`}><Icon size={18} /></div>
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
      <div className="metric-note">{note}</div>
    </article>
  )
}

function FleetApp() {
  const location = useLocation()
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [isMobileViewport, setIsMobileViewport] = useState(() => window.innerWidth <= 820)
  const [range, setRange] = useState('Today')
  const [vehicleFilter, setVehicleFilter] = useState('All vehicles')
  const [locationFilter, setLocationFilter] = useState('All locations')
  const [severityFilter, setSeverityFilter] = useState('All severities')
  const toast = useToast()
  const pageTitle = sectionTitles[location.pathname] ?? 'Fleet operations'
  const demo = dataMode === 'mock'

  useEffect(() => {
    const updateViewport = () => setIsMobileViewport(window.innerWidth <= 820)
    window.addEventListener('resize', updateViewport)
    return () => window.removeEventListener('resize', updateViewport)
  }, [])

  if (location.pathname === '/login') return <LoginPage />

  const toggleSidebar = () => {
    if (isMobileViewport) {
      setSidebarOpen((open) => !open)
      return
    }
    setSidebarCollapsed((collapsed) => !collapsed)
  }

  return (
    <div className={`app-shell ${sidebarOpen ? 'sidebar-open' : ''} ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <aside className="sidebar">
        <Link to="/" className="brand-lockup" aria-label="Logiscope dashboard">
          <div className="brand-mark"><span /><span /><span /></div>
          <span className="brand-name">LOGISCOPE<small>FLEET INTELLIGENCE</small></span>
        </Link>
        <button type="button" className="sidebar-toggle" aria-label={isMobileViewport ? sidebarOpen ? 'Close navigation' : 'Open navigation' : sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={isMobileViewport ? sidebarOpen : !sidebarCollapsed} onClick={toggleSidebar}>
          <Menu aria-hidden="true" size={20} strokeWidth={1.8} />
        </button>
        <div className="workspace-switcher">
          <div className="workspace-avatar">N</div>
          <div><strong>Northstar Logistics</strong><small>Operations workspace</small></div>
          <ChevronDown size={15} />
        </div>
        <div className="nav-caption">WORKSPACE</div>
        <nav className="primary-nav" aria-label="Main navigation">
          {navigation.map(({ label, path, icon: Icon }) => (
            <NavLink key={path} to={path} end={path === '/'} onClick={() => setSidebarOpen(false)} aria-label={label} title={sidebarCollapsed ? label : undefined} className={({ isActive }) => `nav-link ${isActive ? 'nav-active' : ''}`}>
              <Icon size={17} strokeWidth={1.8} /><span>{label}</span>
              {path === '/alerts' && <span className="nav-count">4</span>}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-status"><span className="status-dot status-dot-warn" /><div><strong>Demo environment</strong><small>Pipeline not connected</small></div></div>
          <button className="nav-link" onClick={() => navigate('/settings')}><CircleHelp size={17} /><span>Help & support</span></button>
          <button className="profile-menu" onClick={() => navigate('/login')}>
            <div className="profile-avatar">AM</div><div><strong>Alex Morgan</strong><small>Fleet manager</small></div><LogOut size={15} />
          </button>
        </div>
      </aside>
      {sidebarOpen && <button className="sidebar-scrim" aria-label="Dismiss navigation overlay" onClick={() => setSidebarOpen(false)} />}
      <div className="main-column">
        <header className="topbar">
          <div className="breadcrumbs"><span>Operations</span><ChevronRight size={14} /><strong>{pageTitle}</strong></div>
          <div className="topbar-right">
            {demo && <span className="demo-badge"><span /> DEMO MODE</span>}
            <button className="icon-button notification-button" aria-label="Notifications" onClick={() => toast.info('You’re all caught up', 'New operational notifications will appear here.')}>
              <Bell size={18} /><i />
            </button>
            <button className="topbar-profile" aria-label="Profile menu" onClick={() => navigate('/settings')}><span>AM</span><ChevronDown size={13} /></button>
          </div>
        </header>
        {demo && <div className="demo-strip"><span>DEMO MODE</span><span>Sample fleet data — no live telemetry connected</span><button onClick={() => navigate('/health')}>System status <ExternalLink size={12} /></button></div>}
        <main className="workspace">
          <Routes>
            <Route path="/" element={<DashboardPage range={range} setRange={setRange} vehicleFilter={vehicleFilter} setVehicleFilter={setVehicleFilter} locationFilter={locationFilter} setLocationFilter={setLocationFilter} severityFilter={severityFilter} setSeverityFilter={setSeverityFilter} />} />
            <Route path="/map" element={<FleetMapPage />} />
            <Route path="/vehicles" element={<VehiclesPage />} />
            <Route path="/geofences" element={<GeofencesPage />} />
            <Route path="/alerts" element={<AlertsPage />} />
            <Route path="/incidents" element={<IncidentsPage />} />
            <Route path="/routes" element={<RoutesPage />} />
            <Route path="/analytics" element={<AnalyticsPage />} />
            <Route path="/health" element={<HealthPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
        <footer className="app-footer"><span>LOGISCOPE · Fleet intelligence</span><span>{demo ? 'Demo data · no automatic refresh' : 'Connected data · refreshes every 30 seconds'} <span className="footer-dot" /></span></footer>
      </div>
    </div>
  )
}

const loginSchema = z.object({
  email: z.string().email('Enter a valid work email address.'),
  password: z.string().min(8, 'Password must be at least 8 characters.'),
})
type LoginValues = z.infer<typeof loginSchema>

function LoginPage() {
  const navigate = useNavigate()
  const [showPassword, setShowPassword] = useState(false)
  const [formMessage, setFormMessage] = useState('')
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  })
  const submit = async (_values: LoginValues) => {
    setFormMessage('Authentication is not connected yet. Use demo access to explore sample fleet data.')
  }

  return (
    <main className="login-page">
      <section className="login-brand-panel">
        <Link to="/" className="brand-lockup">
          <div className="brand-mark"><span /><span /><span /></div>
          <span className="brand-name">LOGISCOPE<small>FLEET INTELLIGENCE</small></span>
        </Link>
        <div className="login-message">
          <div className="eyebrow">CONTEXT-AWARE EXCEPTION INTELLIGENCE</div>
          <h1>Clarity across<br />every mile.</h1>
          <p>One operational view for your vehicles, geofences and the exceptions that need your attention.</p>
          <div className="login-proof"><span><Check size={14} /></span> Explainable alerts, built for dispatch teams</div>
        </div>
        <div className="login-panel-foot">© 2026 Logiscope <span>Secure fleet operations</span></div>
      </section>
      <section className="login-form-panel">
        <form className="login-card" onSubmit={handleSubmit(submit)} noValidate>
          <div className="eyebrow">WELCOME BACK</div>
          <h2>Sign in to your workspace</h2>
          <p className="login-subtitle">Use your work account to continue.</p>
          {formMessage && <div className="form-message" role="status"><AlertTriangle size={17} /><span>{formMessage}</span></div>}
          <label className="field-label" htmlFor="login-email">Work email</label>
          <input className={`form-control ${errors.email ? 'input-error' : ''}`} id="login-email" type="email" autoComplete="email" placeholder="name@company.com" {...register('email')} />
          {errors.email && <span className="field-error">{errors.email.message}</span>}
          <label className="field-label password-label" htmlFor="login-password">Password</label>
          <div className="password-input">
            <input className={`form-control ${errors.password ? 'input-error' : ''}`} id="login-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password" {...register('password')} />
            <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword((value) => !value)}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button>
          </div>
          {errors.password && <span className="field-error">{errors.password.message}</span>}
          <div className="login-options"><label><input type="checkbox" /> Remember me</label><button type="button" onClick={() => setFormMessage('Password recovery will be available when authentication is connected.')}>Forgot password?</button></div>
          <button className="button button-primary login-submit" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Signing in…' : 'Sign in'}<ChevronRight size={17} /></button>
          <div className="login-divider"><span>OR</span></div>
          <button className="button button-secondary login-submit" type="button" onClick={() => navigate('/')}>Explore demo workspace</button>
          <div className="login-demo-note"><span className="status-dot status-dot-warn" /> Demo environment · sample data only</div>
        </form>
      </section>
    </main>
  )
}

function DashboardPage({ range, setRange, vehicleFilter, setVehicleFilter, locationFilter, setLocationFilter, severityFilter, setSeverityFilter }: { range: string; setRange: (value: string) => void; vehicleFilter: string; setVehicleFilter: (value: string) => void; locationFilter: string; setLocationFilter: (value: string) => void; severityFilter: string; setSeverityFilter: (value: string) => void }) {
  const toast = useToast()
  const vehiclesQuery = useQuery({ queryKey: ['vehicles'], queryFn: fleetApi.vehicles })
  const alertsQuery = useQuery({ queryKey: ['alerts'], queryFn: fleetApi.alerts })
  const deliveriesQuery = useQuery({ queryKey: ['deliveries'], queryFn: fleetApi.deliveries, enabled: dataMode === 'api' })
  const vehicles = vehiclesQuery.data ?? []
  const alerts = alertsQuery.data ?? []
  const deliveries = deliveriesQuery.data ?? []
  const activeDeliveries = deliveries.filter((delivery) => !['delivered', 'complete', 'resolved'].includes(delivery.status.toLowerCase())).length
  const locations = [...new Set(vehicles.map((vehicle) => vehicle.locationName).filter((value): value is string => Boolean(value)))]
  const filteredVehicles = vehicles.filter((vehicle) => (vehicleFilter === 'All vehicles' || vehicle.id === vehicleFilter) && (locationFilter === 'All locations' || vehicle.locationName === locationFilter))
  const vehicleIds = new Set(filteredVehicles.map((vehicle) => vehicle.id))
  const openAlerts = alerts.filter((alert) => alert.status === 'Open' && vehicleIds.has(alert.vehicleId))
  const filteredAlerts = severityFilter === 'All severities' ? openAlerts : openAlerts.filter((alert) => alert.severity === severityFilter)
  const activeVehicles = filteredVehicles.filter((vehicle) => vehicle.status !== 'Inactive').length
  const fleetRatio = vehicles.length ? filteredVehicles.length / vehicles.length : 0
  const alertRatio = openAlerts.length ? filteredAlerts.length / openAlerts.length : 1
  const filteredSeries = useMemo(() => activitySeries.map((point) => ({
    ...point,
    active: Math.round(point.active * fleetRatio * (range === 'Today' ? 1 : range === '7 days' ? 1.15 : 1.28)),
    alerts: Math.round(point.alerts * alertRatio),
  })), [range, fleetRatio, alertRatio])
  const currentSeveritySeries = severitySeries
    .map((item) => ({ ...item, value: filteredAlerts.filter((alert) => (alert.severity === 'Informational' ? item.name === 'Info' : alert.severity === item.name)).length }))
    .filter((item) => severityFilter === 'All severities' || item.name === (severityFilter === 'Informational' ? 'Info' : severityFilter))
  const refresh = async () => {
    const results = await Promise.all([vehiclesQuery.refetch(), alertsQuery.refetch()])
    if (results.some((result) => result.isError)) return
    toast.success('Data refreshed', 'Fleet metrics and alerts are up to date.')
  }

  return (
    <div className="page-content">
      <PageTitle eyebrow={format(new Date(), 'EEEE, MMMM d, yyyy').toUpperCase()} title="Fleet command centre" description="A clear view of today’s operations and the exceptions that need attention." actions={<><select className="select-control" value={range} onChange={(event) => setRange(event.target.value)} aria-label="Date range"><option>Today</option><option>7 days</option><option>30 days</option></select><select className="select-control" value={vehicleFilter} onChange={(event) => setVehicleFilter(event.target.value)} aria-label="Filter by vehicle"><option>All vehicles</option>{vehicles.map((vehicle) => <option key={vehicle.id}>{vehicle.id}</option>)}</select><select className="select-control" value={locationFilter} onChange={(event) => setLocationFilter(event.target.value)} aria-label="Filter by location"><option>All locations</option>{locations.map((location) => <option key={location}>{location}</option>)}</select><select className="select-control" value={severityFilter} onChange={(event) => setSeverityFilter(event.target.value)} aria-label="Filter by severity"><option>All severities</option><option>Critical</option><option>High</option><option>Medium</option><option>Informational</option></select><button className="button button-secondary" onClick={() => void refresh()}><Activity size={15} /> Refresh data</button></>} />
      {vehiclesQuery.isError || alertsQuery.isError ? <StatePanel kind="error" title="Some fleet data could not be loaded" description="Check the configured API connection and try again." action={<button className="button button-secondary" onClick={() => { void vehiclesQuery.refetch(); void alertsQuery.refetch() }}>Retry</button>} /> : null}
      {(vehiclesQuery.isLoading || alertsQuery.isLoading) ? <StatePanel kind="loading" title="Loading fleet overview" description="Collecting vehicle and alert data…" /> : (
        <>
          <div className={`metrics-grid ${deliveries.length ? 'metrics-grid-deliveries' : ''}`}>
            <MetricCard label="Total vehicles" value={filteredVehicles.length} note="Vehicles in selected scope" icon={Truck} />
            <MetricCard label="Active vehicles" value={activeVehicles} note={`${filteredVehicles.length ? Math.round((activeVehicles / filteredVehicles.length) * 100) : 0}% of selected fleet`} icon={Activity} tone="green" />
            <MetricCard label="Inactive vehicles" value={filteredVehicles.filter((vehicle) => vehicle.status === 'Inactive').length} note="Including stale GPS positions" icon={WifiOff} tone="orange" />
            <MetricCard label="Open exceptions" value={openAlerts.length} note="Requires review" icon={AlertTriangle} tone="orange" />
            <MetricCard label="Critical alerts" value={openAlerts.filter((alert) => alert.severity === 'Critical').length} note="Needs immediate attention" icon={ShieldAlert} tone="red" />
            {deliveries.length > 0 && <MetricCard label="Active deliveries" value={activeDeliveries} note="From connected delivery data" icon={Boxes} tone="green" />}
          </div>
          <div className="dashboard-grid">
            <section className="panel activity-panel">
              <div className="panel-heading"><div><h2>Fleet activity</h2><p>Vehicles reporting through the day</p></div></div>
              {dataMode === 'mock' ? <>
                <div className="chart-legend"><span><i className="legend-vehicle" /> Active vehicles</span><span><i className="legend-alert" /> Exceptions</span></div>
                <div className="activity-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={filteredSeries} margin={{ top: 8, right: 6, left: -22, bottom: 0 }}><defs><linearGradient id="activeFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#14b8a6" stopOpacity={0.17} /><stop offset="100%" stopColor="#14b8a6" stopOpacity={0} /></linearGradient></defs><CartesianGrid stroke="#edf0f3" vertical={false} /><XAxis dataKey="time" axisLine={false} tickLine={false} tick={{ fill: '#8a94a2', fontSize: 11 }} dy={9} /><YAxis axisLine={false} tickLine={false} tick={{ fill: '#8a94a2', fontSize: 11 }} /><Tooltip contentStyle={{ borderRadius: 9, border: '1px solid #e7ebef', fontSize: 12 }} /><Area type="monotone" dataKey="active" stroke="#14b8a6" strokeWidth={2.5} fill="url(#activeFill)" /><Area type="monotone" dataKey="alerts" stroke="#f59e0b" strokeWidth={1.8} fill="transparent" /></AreaChart></ResponsiveContainer></div>
              </> : <StatePanel kind="empty" title="Activity trends unavailable" description="Connect a historical analytics feed to show trends for live fleet data." />}
            </section>
            <section className="panel severity-panel">
              <div className="panel-heading"><div><h2>Alert distribution</h2><p>Open exceptions by severity</p></div><select className="small-select" value={severityFilter} onChange={(event) => setSeverityFilter(event.target.value)} aria-label="Filter dashboard alerts"><option>All severities</option><option>Critical</option><option>High</option><option>Medium</option><option>Informational</option></select></div>
              <div className="severity-chart"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={currentSeveritySeries} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="88%" paddingAngle={4} stroke="none">{currentSeveritySeries.map((entry) => <Cell key={entry.name} fill={entry.color} />)}</Pie><Tooltip /></PieChart></ResponsiveContainer><div className="donut-label"><strong>{filteredAlerts.length}</strong><span>open alerts</span></div></div>
              <div className="severity-legend">{currentSeveritySeries.map((entry) => <div key={entry.name}><span><i style={{ backgroundColor: entry.color }} />{entry.name}</span><strong>{entry.value}</strong></div>)}</div>
            </section>
          </div>
          <div className="dashboard-grid lower-grid">
            <section className="panel alerts-panel">
              <div className="panel-heading"><div><h2>Recent exceptions</h2><p>Prioritised alerts across your fleet</p></div><Link className="text-link" to="/alerts">View all <ChevronRight size={15} /></Link></div>
              {filteredAlerts.length ? <div className="alert-list">{filteredAlerts.slice(0, 4).map((alert) => <AlertRow key={alert.id} alert={alert} />)}</div> : <StatePanel kind="empty" title="No open alerts" description="There are no exceptions for this severity." />}
            </section>
            <section className="panel summary-panel">
              <div className="panel-heading"><div><h2>Fleet status</h2><p>Current vehicle availability</p></div><Link className="text-link" to="/vehicles">Vehicles <ChevronRight size={15} /></Link></div>
              <div className="status-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={[{ status: 'Active', count: filteredVehicles.filter((v) => v.status === 'Active').length }, { status: 'Idle', count: filteredVehicles.filter((v) => v.status === 'Idle').length }, { status: 'Inactive', count: filteredVehicles.filter((v) => v.status === 'Inactive').length }]} barSize={30}><CartesianGrid stroke="#edf0f3" vertical={false} /><XAxis dataKey="status" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#8a94a2' }} /><YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#8a94a2' }} /><Tooltip /><Bar dataKey="count" radius={[5, 5, 0, 0]}>{['#14b8a6', '#f59e0b', '#a8b0ba'].map((color) => <Cell key={color} fill={color} />)}</Bar></BarChart></ResponsiveContainer></div>
              <div className="operational-note"><span className="note-icon"><Clock3 size={15} /></span><span><strong>Operational summary</strong><small>{deliveries.length ? `${activeDeliveries} active deliveries from connected data` : 'Delivery data is not connected yet.'}</small></span></div>
              <div className="recent-activity"><strong>Recent activity</strong>{filteredAlerts.slice(0, 3).map((alert) => <div key={alert.id}><i className={`mark-${alert.severity.toLowerCase()}`} /><span><b>{alert.title}</b><small>{alert.vehicleId} · {formatDistanceToNow(parseISO(alert.generatedAt), { addSuffix: true })}</small></span></div>)}</div>
            </section>
          </div>
        </>
      )}
    </div>
  )
}

function AlertRow({ alert }: { alert: Alert }) {
  return (
    <Link to="/alerts" className="alert-row">
      <span className={`severity-mark mark-${alert.severity.toLowerCase()}`} />
      <div className="alert-row-copy"><strong>{alert.title}</strong><small>{alert.vehicleId} · {alert.location ?? 'Location unavailable'}</small></div>
      <StatusPill>{alert.severity}</StatusPill>
      <time>{formatDistanceToNow(parseISO(alert.generatedAt), { addSuffix: true })}</time>
      <ChevronRight size={15} className="row-chevron" />
    </Link>
  )
}

function FleetMapPage() {
  const vehiclesQuery = useQuery({ queryKey: ['vehicles'], queryFn: fleetApi.vehicles })
  const zonesQuery = useQuery({ queryKey: ['zones'], queryFn: fleetApi.zones })
  const alertsQuery = useQuery({ queryKey: ['alerts'], queryFn: fleetApi.alerts })
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('All vehicles')
  const [severity, setSeverity] = useState('All severities')
  const [selected, setSelected] = useState<Vehicle | null>(null)
  const [fitRequested, setFitRequested] = useState(0)
  const [mapFullscreen, setMapFullscreen] = useState(false)
  const mapCanvasRef = useRef<HTMLDivElement>(null)
  const toast = useToast()
  const vehicles = vehiclesQuery.data ?? []
  const zones = zonesQuery.data ?? []
  const alertVehicleIds = new Set((alertsQuery.data ?? []).filter((alert) => severity === 'All severities' || alert.severity === severity).map((alert) => alert.vehicleId))
  const shown = vehicles.filter((vehicle) => (status === 'All vehicles' || vehicle.status === status) && (severity === 'All severities' || alertVehicleIds.has(vehicle.id)) && `${vehicle.id} ${vehicle.locationName ?? ''}`.toLowerCase().includes(search.toLowerCase()))

  useEffect(() => {
    const handleFullscreenChange = () => setMapFullscreen(document.fullscreenElement === mapCanvasRef.current)
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange)
  }, [])

  const toggleMapFullscreen = async () => {
    const canvas = mapCanvasRef.current
    if (!canvas) return
    try {
      if (document.fullscreenElement === canvas) await document.exitFullscreen()
      else if (canvas.requestFullscreen) await canvas.requestFullscreen()
      else toast.warning('Fullscreen unavailable', 'Your browser does not support fullscreen maps.')
    } catch {
      toast.warning('Fullscreen unavailable', 'The browser could not open the map in fullscreen.')
    }
  }

  if (vehiclesQuery.isLoading || zonesQuery.isLoading || alertsQuery.isLoading) return <StatePanel kind="loading" title="Loading fleet locations" description="Preparing the map and vehicle positions…" />
  if (vehiclesQuery.isError || zonesQuery.isError || alertsQuery.isError) return <StatePanel kind="error" title="Map data unavailable" description="Vehicle, geofence or alert data could not be retrieved." action={<button className="button button-secondary" onClick={() => { void vehiclesQuery.refetch(); void zonesQuery.refetch(); void alertsQuery.refetch() }}>Retry</button>} />

  return (
    <div className="page-content">
      <PageTitle eyebrow="FLEET VISIBILITY" title="Live fleet map" description="Vehicle locations and operating zones. GPS timestamps indicate the age of each position." actions={<button className="button button-secondary" onClick={() => { setSelected(null); setFitRequested((value) => value + 1) }}><MapPin size={15} /> Fit all vehicles</button>} />
      <section className="map-workspace panel">
        <div className="map-sidebar">
          <div className="map-filters"><label className="search-field"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find vehicle" aria-label="Search map vehicles" /></label><select value={status} onChange={(event) => setStatus(event.target.value)} className="select-control" aria-label="Filter map by status"><option>All vehicles</option><option>Active</option><option>Idle</option><option>Inactive</option></select><select value={severity} onChange={(event) => setSeverity(event.target.value)} className="select-control" aria-label="Filter map by severity"><option>All severities</option><option>Critical</option><option>High</option><option>Medium</option><option>Informational</option></select></div>
          <div className="map-vehicle-list">
            {shown.map((vehicle) => <button key={vehicle.id} className={`map-vehicle-item ${selected?.id === vehicle.id ? 'selected' : ''}`} onClick={() => setSelected(vehicle)}>
              <span className={`vehicle-dot ${vehicle.status === 'Inactive' ? 'dot-inactive' : ''}`} /><span className="map-vehicle-copy"><strong>{vehicle.id}</strong><small>{vehicle.locationName}</small></span><ChevronRight size={15} />
            </button>)}
            {!shown.length && <div className="empty-inline">No vehicles match this filter.</div>}
          </div>
          <div className="map-legend"><strong>Map legend</strong><div><i className="legend-dot vehicle-blue" /> Vehicles</div><div><i className="legend-dot warehouse-purple" /> Warehouses</div><div><i className="legend-dot delivery-green" /> Delivery zones</div><div><i className="legend-dot restricted-red" /> Restricted zones</div><div><i className="legend-dot inactive-grey" /> Inactive / stale</div></div>
        </div>
        <div ref={mapCanvasRef} className="map-canvas">
          <MapContainer center={[12.9716, 77.6412]} zoom={11} scrollWheelZoom zoomControl={false} className="leaflet-map">
            <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
            {zones.map((zone) => {
              const style = { color: zone.category === 'Warehouse' ? '#7c3aed' : zone.category === 'Restricted' ? '#dc2626' : '#16a34a', fillOpacity: 0.08, weight: 1.5 }
              return zone.geometry === 'polygon' && zone.boundary?.length
                ? <Polygon key={zone.id} positions={zone.boundary.map(({ lat, lng }) => [lat, lng] as [number, number])} pathOptions={style} />
                : <Circle key={zone.id} center={[zone.center.lat, zone.center.lng]} radius={zone.radiusMeters ?? 600} pathOptions={style} />
            })}
            {zones.filter((zone) => zone.category === 'Warehouse').map((zone) => <CircleMarker key={`hub-${zone.id}`} center={[zone.center.lat, zone.center.lng]} radius={8} pathOptions={{ color: '#7c3aed', fillColor: '#7c3aed', fillOpacity: 1 }} />)}
            {shown.filter((vehicle) => vehicle.coordinates).map((vehicle) => <CircleMarker key={vehicle.id} center={[vehicle.coordinates!.lat, vehicle.coordinates!.lng]} radius={selected?.id === vehicle.id ? 9 : 6} pathOptions={{ color: vehicle.status === 'Inactive' ? '#8b95a1' : '#2563eb', fillColor: vehicle.status === 'Inactive' ? '#8b95a1' : '#2563eb', fillOpacity: 0.95 }} eventHandlers={{ click: () => setSelected(vehicle) }} />)}
            <MapControls vehicles={shown} fitRequested={fitRequested} fullscreen={mapFullscreen} onToggleFullscreen={() => void toggleMapFullscreen()} />
          </MapContainer>
          {dataMode === 'mock' && <div className="map-status-chip"><span className="status-dot status-dot-warn" /> DEMO COORDINATES</div>}
          {selected && <div className="selected-vehicle-card"><button aria-label="Close vehicle details" className="selected-close" onClick={() => setSelected(null)}><X size={16} /></button><div className="eyebrow">SELECTED VEHICLE</div><h3>{selected.id}</h3><div className="selected-vehicle-location"><MapPin size={14} />{selected.locationName ?? 'Location unavailable'}</div><div className="selected-vehicle-meta"><span>Status</span><StatusPill plain>{selected.status}</StatusPill></div>{demoCapabilities.speedAvailable && selected.speedKph !== undefined && <div className="selected-vehicle-meta"><span>Speed</span><strong>{selected.speedKph} km/h</strong></div>}<div className="selected-vehicle-meta"><span>Last update</span><strong>{vehicleUpdateLabel(selected)}</strong></div></div>}
        </div>
      </section>
    </div>
  )
}

function MapControls({ vehicles, fitRequested, fullscreen, onToggleFullscreen }: { vehicles: Vehicle[]; fitRequested: number; fullscreen: boolean; onToggleFullscreen: () => void }) {
  const map = useMap()
  useEffect(() => {
    const container = map.getContainer()
    const invalidateSize = () => map.invalidateSize()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(invalidateSize)
    observer?.observe(container)
    window.addEventListener('resize', invalidateSize)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', invalidateSize)
    }
  }, [map])
  const fitVehicles = () => {
    const positions = vehicles.filter((vehicle) => vehicle.coordinates).map((vehicle) => [vehicle.coordinates!.lat, vehicle.coordinates!.lng] as [number, number])
    if (positions.length) map.fitBounds(positions, { padding: [40, 40], maxZoom: 12 })
  }
  useEffect(() => { if (fitRequested > 0) fitVehicles() }, [fitRequested, map])
  return (
    <div className="map-control-stack" onClick={(event) => event.stopPropagation()} aria-label="Map controls">
      <button className="map-control-button" onClick={onToggleFullscreen} aria-label={fullscreen ? 'Exit map fullscreen' : 'View map fullscreen'} title={fullscreen ? 'Exit fullscreen' : 'View fullscreen'}>
        {fullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
      </button>
      <button className="map-control-button" onClick={() => map.zoomIn()} aria-label="Zoom in" title="Zoom in"><ZoomIn size={17} /></button>
      <button className="map-control-button" onClick={() => map.zoomOut()} aria-label="Zoom out" title="Zoom out"><ZoomOut size={17} /></button>
      <button className="map-control-button" onClick={fitVehicles} aria-label="Fit visible vehicles" title="Fit visible vehicles"><MapIcon size={17} /></button>
    </div>
  )
}

function ZonePickerEvents({ onPick }: { onPick: (point: { lat: number; lng: number }) => void }) {
  useMapEvents({ click: (event) => onPick({ lat: event.latlng.lat, lng: event.latlng.lng }) })
  return null
}

function VehiclesPage() {
  const query = useQuery({ queryKey: ['vehicles'], queryFn: fleetApi.vehicles })
  const location = useLocation()
  const [search, setSearch] = useState(new URLSearchParams(location.search).get('q') ?? '')
  const [status, setStatus] = useState('All statuses')
  const [sortAscending, setSortAscending] = useState(true)
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<Vehicle | null>(null)
  const pageSize = 6
  const filtered = useMemo(() => (query.data ?? []).filter((vehicle) => (status === 'All statuses' || vehicle.status === status) && `${vehicle.id} ${vehicle.type ?? ''} ${vehicle.locationName ?? ''}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => sortAscending ? a.id.localeCompare(b.id) : b.id.localeCompare(a.id)), [query.data, search, status, sortAscending])
  const pages = Math.ceil(filtered.length / pageSize)

  return (
    <div className="page-content">
      <PageTitle eyebrow="FLEET DIRECTORY" title="Vehicles" description="Monitor vehicle status, last known locations and associated exceptions." actions={<button className="button button-secondary" onClick={() => void query.refetch()}><Activity size={15} /> Refresh</button>} />
      <section className="panel table-panel vehicles-table-panel">
        <div className="table-toolbar"><div className="table-count">{filtered.length} vehicles <span>·</span> {dataMode === 'mock' ? 'Demo fleet' : 'Connected fleet'}</div><div className="table-controls"><label className="search-field"><Search size={15} /><input aria-label="Search vehicles" placeholder="Search vehicles..." value={search} onChange={(event) => { setSearch(event.target.value); setPage(0) }} /></label><select className="select-control" value={status} onChange={(event) => { setStatus(event.target.value); setPage(0) }} aria-label="Filter vehicles by status"><option>All statuses</option><option>Active</option><option>Idle</option><option>Inactive</option></select></div></div>
        {query.isLoading ? <StatePanel kind="loading" title="Loading vehicles" description="Getting the latest fleet list…" /> : query.isError ? <StatePanel kind="error" title="Vehicle list unavailable" description="The fleet service could not be reached." action={<button className="button button-secondary" onClick={() => void query.refetch()}>Retry</button>} /> : filtered.length ? (
          <>
            <div className="table-scroll"><table><thead><tr><th><button className="sort-button" onClick={() => setSortAscending((value) => !value)}>Vehicle ID {sortAscending ? <ArrowDown size={13} /> : <ArrowUp size={13} />}</button></th><th>Vehicle type</th><th>Status</th><th>Last location</th><th>Last update</th><th>Current zone</th><th>Alerts</th><th /></tr></thead><tbody>{filtered.slice(page * pageSize, (page + 1) * pageSize).map((vehicle) => <tr key={vehicle.id}><td><button className="vehicle-link" onClick={() => setSelected(vehicle)}>{vehicle.id}</button></td><td>{vehicle.type ?? '—'}</td><td><StatusPill plain>{vehicle.status}</StatusPill></td><td><span className="location-cell"><MapPin size={13} />{vehicle.locationName ?? 'Unavailable'}</span></td><td>{vehicleUpdateLabel(vehicle)}</td><td>{vehicle.currentZone ?? '—'}</td><td>{vehicle.activeAlerts ? <span className="alert-count">{vehicle.activeAlerts}</span> : <span className="muted-copy">—</span>}</td><td><button className="row-action" aria-label={`View ${vehicle.id}`} onClick={() => setSelected(vehicle)}><MoreHorizontal size={17} /></button></td></tr>)}</tbody></table></div>
            <div className="table-pagination"><span>Showing {page * pageSize + 1}–{Math.min((page + 1) * pageSize, filtered.length)} of {filtered.length}</span><div><button className="pagination-button" disabled={page === 0} onClick={() => setPage((value) => value - 1)} aria-label="Previous page"><ChevronLeft size={16} /></button><span>Page {page + 1} of {Math.max(pages, 1)}</span><button className="pagination-button" disabled={page >= pages - 1} onClick={() => setPage((value) => value + 1)} aria-label="Next page"><ChevronRight size={16} /></button></div></div>
          </>
        ) : <StatePanel kind="empty" title="No vehicles found" description="Try adjusting your search or filters." action={<button className="button button-secondary" onClick={() => { setSearch(''); setStatus('All statuses') }}>Clear filters</button>} />}
      </section>
      {selected && <div className="side-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null) }}><aside className="detail-drawer"><button className="drawer-close" aria-label="Close vehicle detail" onClick={() => setSelected(null)}><X size={18} /></button><div className="eyebrow">VEHICLE OVERVIEW</div><h2>{selected.id}</h2><p>{selected.type ?? 'Vehicle type not provided'}</p><StatusPill plain>{selected.status}</StatusPill><div className="drawer-section"><h3>Latest telemetry</h3><div className="detail-line"><span>Last update</span><strong>{vehicleUpdateLabel(selected)}</strong></div><div className="detail-line"><span>Location</span><strong>{selected.locationName ?? 'Unavailable'}</strong></div><div className="detail-line"><span>Current zone</span><strong>{selected.currentZone ?? 'Unavailable'}</strong></div>{demoCapabilities.speedAvailable && <div className="detail-line"><span>Speed</span><strong>{selected.speedKph ?? '—'}{selected.speedKph !== undefined ? ' km/h' : ''}</strong></div>}{demoCapabilities.gpsAccuracyAvailable && <div className="detail-line"><span>GPS accuracy</span><strong>{selected.gpsAccuracyMeters ?? '—'}{selected.gpsAccuracyMeters !== undefined ? ' m' : ''}</strong></div>}</div><div className="drawer-section"><h3>Operational history</h3><p className="muted-copy">Movement history and zone events will be available when connected telemetry is configured.</p></div><Link to="/alerts" className="button button-secondary full-button">View related alerts <ChevronRight size={15} /></Link></aside></div>}
    </div>
  )
}

const zoneSchema = z.object({
  name: z.string().min(2, 'Enter a zone name.'),
  category: z.enum(['Warehouse', 'Delivery', 'Restricted', 'Temporary', 'Other']),
  description: z.string().optional(),
  severity: z.enum(['Critical', 'High', 'Medium', 'Informational']),
  operatingHours: z.string().min(1, 'Enter operating hours.'),
  geometry: z.enum(['circle', 'polygon']),
  radiusMeters: z.coerce.number().min(100, 'Radius must be at least 100 m.').max(10000, 'Radius must be 10,000 m or less.'),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
})
type ZoneValues = z.infer<typeof zoneSchema>
type ZoneForm = UseFormReturn<z.input<typeof zoneSchema>, unknown, ZoneValues>
type PolygonPoint = { lat: number; lng: number }

function GeofencesPage() {
  const queryClient = useQueryClient()
  const toast = useToast()
  const query = useQuery({ queryKey: ['zones'], queryFn: fleetApi.zones })
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('All categories')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Zone | null>(null)
  const [deleting, setDeleting] = useState<Zone | null>(null)
  const [polygonPoints, setPolygonPoints] = useState<NonNullable<Zone['boundary']>>([])
  const [polygonError, setPolygonError] = useState('')
  const form = useForm<z.input<typeof zoneSchema>, unknown, ZoneValues>({ resolver: zodResolver(zoneSchema), defaultValues: { name: '', category: 'Delivery', description: '', severity: 'Medium', operatingHours: '24 hours', geometry: 'circle', radiusMeters: 500, latitude: 12.9716, longitude: 77.6412 } })
  const { reset, setValue, watch } = form
  const geometry = watch('geometry')
  const zones = (query.data ?? []).filter((zone) => (category === 'All categories' || zone.category === category) && `${zone.name} ${zone.description ?? ''}`.toLowerCase().includes(search.toLowerCase()))
  const beginCreate = () => { setEditing(null); setPolygonPoints([]); setPolygonError(''); reset({ name: '', category: 'Delivery', description: '', severity: 'Medium', operatingHours: '24 hours', geometry: 'circle', radiusMeters: 500, latitude: 12.9716, longitude: 77.6412 }); setFormOpen(true) }
  const beginEdit = (zone: Zone) => { setEditing(zone); setPolygonPoints(zone.boundary ?? []); setPolygonError(''); reset({ name: zone.name, category: zone.category, description: zone.description ?? '', severity: zone.severity ?? 'Medium', operatingHours: zone.operatingHours ?? '24 hours', geometry: zone.geometry ?? 'circle', radiusMeters: zone.radiusMeters ?? 500, latitude: zone.center.lat, longitude: zone.center.lng }); setFormOpen(true) }
  const submit = async (values: ZoneValues) => {
    if (values.geometry === 'polygon' && polygonPoints.length < 3) {
      setPolygonError('Add at least three boundary points by clicking the map.')
      return
    }
    try {
      const center = values.geometry === 'circle'
        ? { lat: values.latitude, lng: values.longitude }
        : polygonPoints.reduce((point, next) => ({ lat: point.lat + next.lat / polygonPoints.length, lng: point.lng + next.lng / polygonPoints.length }), { lat: 0, lng: 0 })
      const zoneData: Omit<Zone, 'id'> = { name: values.name, category: values.category, description: values.description, severity: values.severity, operatingHours: values.operatingHours, geometry: values.geometry, radiusMeters: values.geometry === 'circle' ? values.radiusMeters : undefined, boundary: values.geometry === 'polygon' ? polygonPoints : undefined, center }
      const saved = editing ? await fleetApi.updateZone(editing.id, zoneData) : await fleetApi.createZone(zoneData)
      queryClient.setQueryData<Zone[]>(['zones'], (current = []) => editing ? current.map((item) => item.id === editing.id ? saved : item) : [...current, saved])
      toast.success(editing ? 'Zone updated' : 'Zone created', `${saved.name} is ready for fleet monitoring.`)
      setFormOpen(false)
    } catch (error) {
      toast.error('Zone operation failed', error instanceof Error ? error.message : 'Please try again.')
    }
  }
  const removeZone = async () => {
    if (!deleting) return
    try {
      await fleetApi.deleteZone(deleting.id)
      queryClient.setQueryData<Zone[]>(['zones'], (current = []) => current.filter((zone) => zone.id !== deleting.id))
      toast.success('Zone deleted', `${deleting.name} has been removed.`)
    } catch (error) {
      toast.error('Zone operation failed', error instanceof Error ? error.message : 'Please try again.')
    } finally { setDeleting(null) }
  }

  return (
    <div className="page-content">
      <PageTitle eyebrow="LOCATION RULES" title="Geofence management" description="Define operational areas and review the zones that shape fleet alerts." actions={<button className="button button-primary" onClick={beginCreate}><Plus size={16} /> Create zone</button>} />
      <div className="zone-summary">{(['Warehouse', 'Delivery', 'Restricted', 'Temporary'] as const).map((type) => <div className="zone-summary-card" key={type}><span className={`zone-type-icon zone-${type.toLowerCase()}`}><MapPin size={16} /></span><div><strong>{(query.data ?? []).filter((zone) => zone.category === type).length}</strong><small>{type} zones</small></div></div>)}</div>
      <section className="panel table-panel geofences-table-panel">
        <div className="table-toolbar"><div className="table-count">{zones.length} zones <span>·</span> Operational areas</div><div className="table-controls"><label className="search-field"><Search size={15} /><input aria-label="Search zones" placeholder="Search zones..." value={search} onChange={(event) => setSearch(event.target.value)} /></label><select className="select-control" value={category} onChange={(event) => setCategory(event.target.value)} aria-label="Filter zone category"><option>All categories</option>{(['Warehouse', 'Delivery', 'Restricted', 'Temporary', 'Other'] as const).map((value) => <option key={value}>{value}</option>)}</select></div></div>
        {query.isLoading ? <StatePanel kind="loading" title="Loading geofences" description="Getting configured zones…" /> : query.isError ? <StatePanel kind="error" title="Geofences unavailable" description="Zone data could not be loaded." action={<button className="button button-secondary" onClick={() => void query.refetch()}>Retry</button>} /> : zones.length ? <div className="table-scroll"><table><thead><tr><th>Zone name</th><th>Category</th><th>Radius</th><th>Location</th><th>Operating hours</th><th /></tr></thead><tbody>{zones.map((zone) => <tr key={zone.id}><td><strong className="table-primary">{zone.name}</strong><small className="table-subtext">{zone.description}</small></td><td><StatusPill plain tone={`zone-${zone.category.toLowerCase()}`}>{zone.category}</StatusPill></td><td>{zone.radiusMeters ? `${zone.radiusMeters.toLocaleString()} m` : 'Polygon'}</td><td>{zone.center.lat.toFixed(3)}, {zone.center.lng.toFixed(3)}</td><td>{zone.operatingHours ?? 'Always active'}</td><td><div className="row-actions"><button className="row-action edit-action" aria-label={`Edit ${zone.name}`} onClick={() => beginEdit(zone)}>Edit</button><button className="row-action row-action-danger" aria-label={`Delete ${zone.name}`} onClick={() => setDeleting(zone)}><X size={15} /></button></div></td></tr>)}</tbody></table></div> : <StatePanel kind="empty" title="No zones match" description="Adjust filters or create a new operational zone." action={<button className="button button-primary" onClick={beginCreate}><Plus size={15} /> Create zone</button>} />}
      </section>
      <ZoneEditor
        open={formOpen}
        editing={editing}
        form={form}
        polygonPoints={polygonPoints}
        polygonError={polygonError}
        onClose={() => setFormOpen(false)}
        onSave={submit}
        onPick={(point) => {
          if (geometry === 'circle') {
            setValue('latitude', point.lat, { shouldValidate: true })
            setValue('longitude', point.lng, { shouldValidate: true })
          } else {
            setPolygonPoints((points) => [...points, point])
            setPolygonError('')
          }
        }}
        onClearPolygon={() => { setPolygonPoints([]); setPolygonError('') }}
      />
      <ConfirmDialog open={Boolean(deleting)} title="Delete this zone?" description={`This will remove “${deleting?.name ?? ''}” from geofence monitoring. This action cannot be undone.`} confirmLabel="Delete zone" onOpenChange={(open) => { if (!open) setDeleting(null) }} onConfirm={() => void removeZone()} />
    </div>
  )
}

function ZoneEditor({ open, editing, form, polygonPoints, polygonError, onClose, onSave, onPick, onClearPolygon }: {
  open: boolean
  editing: Zone | null
  form: ZoneForm
  polygonPoints: PolygonPoint[]
  polygonError: string
  onClose: () => void
  onSave: SubmitHandler<ZoneValues>
  onPick: (point: PolygonPoint) => void
  onClearPolygon: () => void
}) {
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = form
  const geometry = watch('geometry')
  const latitude = Number(watch('latitude')) || 12.9716
  const longitude = Number(watch('longitude')) || 77.6412
  if (!open) return null

  return (
    <div className="dialog-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <form className="editor-dialog" role="dialog" aria-modal="true" aria-labelledby="zone-editor-title" onSubmit={handleSubmit(onSave)} noValidate>
        <button type="button" className="dialog-x" aria-label="Close zone form" onClick={onClose}><X size={18} /></button>
        <div className="eyebrow">GEOFENCE CONFIGURATION</div>
        <h2 id="zone-editor-title">{editing ? 'Edit zone' : 'Create a geofence'}</h2>
        <p>Set an operational boundary for fleet monitoring.</p>
        <label className="field-label" htmlFor="zone-name">Zone name</label>
        <input id="zone-name" className="form-control" placeholder="e.g. South cross-dock" {...register('name')} />
        {errors.name && <span className="field-error">{errors.name.message}</span>}
        <label className="field-label" htmlFor="zone-category">Category</label>
        <select id="zone-category" className="form-control" {...register('category')}>
          {(['Warehouse', 'Delivery', 'Restricted', 'Temporary', 'Other'] as const).map((value) => <option key={value}>{value}</option>)}
        </select>
        <label className="field-label" htmlFor="zone-severity">Alert severity</label>
        <select id="zone-severity" className="form-control" {...register('severity')}>
          {(['Critical', 'High', 'Medium', 'Informational'] as const).map((value) => <option key={value}>{value}</option>)}
        </select>
        <label className="field-label" htmlFor="zone-hours">Operating hours</label>
        <input id="zone-hours" className="form-control" placeholder="24 hours or 08:00–18:00" {...register('operatingHours')} />
        {errors.operatingHours && <span className="field-error">{errors.operatingHours.message}</span>}
        <label className="field-label" htmlFor="zone-description">Description <span className="optional-label">Optional</span></label>
        <textarea id="zone-description" className="form-control textarea-control" placeholder="Describe this area" {...register('description')} />
        <label className="field-label" htmlFor="zone-geometry">Boundary shape</label>
        <select id="zone-geometry" className="form-control" {...register('geometry')}>
          <option value="circle">Circle</option>
          <option value="polygon">Polygon</option>
        </select>
        {geometry === 'circle' ? (
          <>
            <label className="field-label" htmlFor="zone-radius">Radius (metres)</label>
            <input id="zone-radius" type="number" className="form-control" {...register('radiusMeters')} />
            {errors.radiusMeters && <span className="field-error">{errors.radiusMeters.message}</span>}
            <div className="zone-coordinates">
              <label className="field-label" htmlFor="zone-latitude">Latitude<input id="zone-latitude" type="number" step="any" className="form-control" {...register('latitude')} /></label>
              <label className="field-label" htmlFor="zone-longitude">Longitude<input id="zone-longitude" type="number" step="any" className="form-control" {...register('longitude')} /></label>
            </div>
            <div className="form-helper"><MapPin size={14} /> Click the map to set the circle centre, or enter coordinates above.</div>
          </>
        ) : <div className="form-helper"><MapPin size={14} /> Click the map to add polygon vertices. At least three points are required.</div>}
        <div className="zone-picker-map">
          <MapContainer center={[latitude, longitude]} zoom={12} scrollWheelZoom={false} className="zone-leaflet-map">
            <TileLayer attribution="&copy; OpenStreetMap" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
            <ZonePickerEvents onPick={onPick} />
            {geometry === 'circle'
              ? <Circle center={[latitude, longitude]} radius={Number(watch('radiusMeters')) || 500} pathOptions={{ color: '#14a999', fillOpacity: 0.12 }} />
              : polygonPoints.length >= 3
                ? <Polygon positions={polygonPoints.map((point) => [point.lat, point.lng] as [number, number])} pathOptions={{ color: '#14a999', fillOpacity: 0.12 }} />
                : polygonPoints.map((point, index) => <CircleMarker key={`${point.lat}-${point.lng}-${index}`} center={[point.lat, point.lng]} radius={5} pathOptions={{ color: '#14a999', fillColor: '#14a999', fillOpacity: 0.9 }} />)}
          </MapContainer>
        </div>
        {geometry === 'polygon' && <div className="polygon-tools"><span>{polygonPoints.length} boundary point{polygonPoints.length === 1 ? '' : 's'}</span><button type="button" className="row-action" onClick={onClearPolygon}>Clear points</button></div>}
        {polygonError && <span className="field-error">{polygonError}</span>}
        <div className="dialog-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
          <button className="button button-primary" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : editing ? 'Save changes' : 'Create zone'}</button>
        </div>
      </form>
    </div>
  )
}

function AlertsPage() {
  const queryClient = useQueryClient()
  const toast = useToast()
  const query = useQuery({ queryKey: ['alerts'], queryFn: fleetApi.alerts })
  const [tab, setTab] = useState('All alerts')
  const [selected, setSelected] = useState<Alert | null>(null)
  const [search, setSearch] = useState('')
  const [note, setNote] = useState('')
  const [assignee, setAssignee] = useState('')
  const alerts = query.data ?? []
  const tabs = ['All alerts', 'Critical', 'High', 'Medium', 'Informational', 'Acknowledged', 'Resolved']
  const visible = alerts.filter((alert) => (tab === 'All alerts' || alert.severity === tab || alert.status === tab) && `${alert.id} ${alert.title} ${alert.vehicleId}`.toLowerCase().includes(search.toLowerCase()))
  const updateAlert = async (alert: Alert, status: Alert['status']) => {
    try {
      if (status === 'Acknowledged') await fleetApi.acknowledgeAlert(alert.id)
      if (status === 'Resolved') await fleetApi.resolveAlert(alert.id)
      queryClient.setQueryData<Alert[]>(['alerts'], (current = []) => current.map((item) => item.id === alert.id ? { ...item, status } : item))
      setSelected((current) => current?.id === alert.id ? { ...current, status } : current)
      toast.success(status === 'Resolved' ? 'Alert resolved' : 'Alert acknowledged', `${alert.id} is now ${status.toLowerCase()}.`)
    } catch (error) { toast.error('Alert operation failed', error instanceof Error ? error.message : 'Please try again.') }
  }
  const saveNote = async () => {
    if (!selected || !note.trim()) return
    try {
      const updated = await fleetApi.updateAlert(selected.id, { note: note.trim() })
      queryClient.setQueryData<Alert[]>(['alerts'], (current = []) => current.map((item) => item.id === selected.id ? updated : item))
      setSelected(updated)
      setNote('')
      toast.success('Note saved', `Your note was added to ${selected.id}.`)
    } catch (error) {
      toast.error('Save failed', error instanceof Error ? error.message : 'Please try again.')
    }
  }
  const assignAlert = async () => {
    if (!selected || !assignee) return
    try {
      const updated = await fleetApi.updateAlert(selected.id, { assignedTo: assignee })
      queryClient.setQueryData<Alert[]>(['alerts'], (current = []) => current.map((item) => item.id === selected.id ? updated : item))
      setSelected(updated)
      toast.success('Alert assigned', `${selected.id} is assigned to ${assignee}.`)
    } catch (error) {
      toast.error('Alert operation failed', error instanceof Error ? error.message : 'Please try again.')
    }
  }

  return (
    <div className="page-content">
      <PageTitle eyebrow="EXCEPTION REVIEW" title="Alert centre" description="Review explainable exceptions, validate their evidence and coordinate follow-up." actions={<button className="button button-secondary" onClick={() => void query.refetch()}><Activity size={15} /> Refresh</button>} />
      <section className="panel table-panel alerts-table-panel">
        <div className="tabs-row" role="tablist" aria-label="Alert categories">{tabs.map((item) => <button role="tab" aria-selected={tab === item} key={item} className={`filter-tab ${tab === item ? 'filter-tab-active' : ''}`} onClick={() => setTab(item)}>{item}{item === 'All alerts' && <span>{alerts.length}</span>}</button>)}</div>
        <div className="table-toolbar"><div className="table-count">{visible.length} alerts <span>·</span> Updated moments ago</div><div className="table-controls"><label className="search-field"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search alerts..." aria-label="Search alerts" /></label></div></div>
        {query.isLoading ? <StatePanel kind="loading" title="Loading alerts" description="Getting exception history…" /> : query.isError ? <StatePanel kind="error" title="Alert centre unavailable" description="Alert data could not be loaded." action={<button className="button button-secondary" onClick={() => void query.refetch()}>Retry</button>} /> : visible.length ? <div className="table-scroll"><table><thead><tr><th>Alert</th><th>Vehicle</th><th>Severity</th><th>Location</th><th>Generated</th><th>Status</th><th /></tr></thead><tbody>{visible.map((alert) => <tr key={alert.id}><td><button className="vehicle-link alert-title-link" onClick={() => { setSelected(alert); setNote(''); setAssignee(alert.assignedTo ?? '') }}>{alert.title}<small>{alert.id} · {alert.category}</small></button></td><td>{alert.vehicleId}</td><td><StatusPill plain>{alert.severity}</StatusPill></td><td>{alert.location ?? 'Unavailable'}</td><td>{formatDistanceToNow(parseISO(alert.generatedAt), { addSuffix: true })}</td><td><StatusPill plain>{alert.status}</StatusPill></td><td><button className="row-action" aria-label={`Open ${alert.id}`} onClick={() => { setSelected(alert); setNote(''); setAssignee(alert.assignedTo ?? '') }}><ChevronRight size={17} /></button></td></tr>)}</tbody></table></div> : <StatePanel kind="empty" title="No alerts in this view" description="Try another severity or clear your search." action={<button className="button button-secondary" onClick={() => { setTab('All alerts'); setSearch('') }}>Clear filters</button>} />}
      </section>
      {selected && <div className="side-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null) }}><aside className="detail-drawer alert-detail"><button className="drawer-close" aria-label="Close alert detail" onClick={() => setSelected(null)}><X size={18} /></button><div className="eyebrow">EXCEPTION DETAILS · {selected.id}</div><h2>{selected.title}</h2><div className="detail-pill-row"><StatusPill plain>{selected.severity}</StatusPill><StatusPill plain>{selected.status}</StatusPill></div><div className="drawer-section"><h3>Event context</h3><div className="detail-line"><span>Vehicle</span><strong>{selected.vehicleId}</strong></div><div className="detail-line"><span>Location</span><strong>{selected.location ?? 'Unavailable'}</strong></div><div className="detail-line"><span>Generated</span><strong>{formatDistanceToNow(parseISO(selected.generatedAt), { addSuffix: true })}</strong></div><div className="detail-line"><span>Assigned to</span><strong>{selected.assignedTo ?? 'Unassigned'}</strong></div>{selected.riskScore !== undefined && <div className="detail-line"><span>Risk score</span><strong>{selected.riskScore}/100</strong></div>}</div><div className="drawer-section explanation-card"><h3>Why was this alert generated?</h3><p>{selected.explanation}</p></div><div className="drawer-section"><h3>Trigger conditions</h3><ul className="condition-list">{selected.triggerConditions.map((condition) => <li key={condition}><Check size={14} />{condition}</li>)}</ul></div><div className="recommendation-card"><strong>Recommended action</strong><p>{selected.recommendedAction ?? 'Review the vehicle context and follow your operating procedure.'}</p></div>{selected.note && <div className="drawer-section"><h3>Investigation note</h3><p className="muted-copy">{selected.note}</p></div>}<label className="field-label" htmlFor="alert-assignee">Assign to</label><div className="assign-row"><select id="alert-assignee" className="form-control" value={assignee} onChange={(event) => setAssignee(event.target.value)}><option value="">Choose an operator</option><option>A. Nair</option><option>R. Shah</option><option>J. Gomez</option></select><button className="button button-secondary" disabled={!assignee} onClick={assignAlert}>Assign</button></div><label className="field-label" htmlFor="alert-note">Add an investigation note</label><textarea id="alert-note" className="form-control textarea-control" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Capture context for your team…" /><button className="button button-secondary full-button note-save" disabled={!note.trim()} onClick={saveNote}>Save note</button><Link to="/incidents" className="text-link related-incidents">View related incidents <ChevronRight size={14} /></Link><div className="drawer-action-row">{selected.status === 'Open' && <button className="button button-secondary" onClick={() => void updateAlert(selected, 'Acknowledged')}>Acknowledge</button>}{selected.status !== 'Resolved' && <button className="button button-primary" onClick={() => void updateAlert(selected, 'Resolved')}><Check size={15} /> Resolve alert</button>}</div></aside></div>}
    </div>
  )
}

function IncidentsPage() {
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ['incidents'], queryFn: fleetApi.incidents })
  const [selected, setSelected] = useState<Incident | null>(null)
  const [note, setNote] = useState('')
  const [incidentAssignee, setIncidentAssignee] = useState('')
  const rows = query.data ?? []
  const toast = useToast()
  const resolve = async (incident: Incident) => {
    try {
      const updated = await fleetApi.updateIncident(incident.id, { status: 'Resolved' })
      queryClient.setQueryData<Incident[]>(['incidents'], (current = []) => current.map((item) => item.id === incident.id ? updated : item))
      setSelected(updated)
      toast.success('Incident resolved', `${incident.id} has been marked as resolved.`)
    } catch (error) {
      toast.error('Incident operation failed', error instanceof Error ? error.message : 'Please try again.')
    }
  }
  const saveNote = async () => {
    if (!selected || !note.trim()) return
    try {
      const updated = await fleetApi.updateIncident(selected.id, { notes: note.trim() })
      queryClient.setQueryData<Incident[]>(['incidents'], (current = []) => current.map((item) => item.id === selected.id ? updated : item))
      setSelected(updated)
      setNote('')
      toast.success('Note saved', `Your investigation note was added to ${selected.id}.`)
    } catch (error) {
      toast.error('Save failed', error instanceof Error ? error.message : 'Please try again.')
    }
  }
  const assignIncident = async () => {
    if (!selected || !incidentAssignee) return
    try {
      const updated = await fleetApi.updateIncident(selected.id, { assignedTo: incidentAssignee })
      queryClient.setQueryData<Incident[]>(['incidents'], (current = []) => current.map((item) => item.id === selected.id ? updated : item))
      setSelected(updated)
      toast.success('Incident assigned', `${selected.id} is assigned to ${incidentAssignee}.`)
    } catch (error) {
      toast.error('Incident operation failed', error instanceof Error ? error.message : 'Please try again.')
    }
  }
  return (
    <div className="page-content">
      <PageTitle eyebrow="CORRELATED EVENTS" title="Incident management" description="Group related alerts into investigations and track ownership through resolution." actions={<button className="button button-secondary" onClick={() => void query.refetch()}><Activity size={15} /> Refresh</button>} />
      <div className="metrics-grid incident-metrics"><MetricCard label="Open incidents" value={rows.filter((item) => item.status !== 'Resolved').length} note="Require follow-up" icon={AlertTriangle} tone="orange" /><MetricCard label="Investigating" value={rows.filter((item) => item.status === 'Investigating').length} note="In active review" icon={Activity} /><MetricCard label="Resolved today" value={rows.filter((item) => item.status === 'Resolved').length} note="Closed by operations" icon={Check} tone="green" /></div>
      <section className="panel table-panel incidents-table-panel"><div className="table-toolbar"><div className="table-count">{rows.length} incidents <span>·</span> Correlated alerts and events</div></div>{query.isLoading ? <StatePanel kind="loading" title="Loading incidents" description="Preparing investigations…" /> : query.isError ? <StatePanel kind="error" title="Incident list unavailable" description="Incident data could not be loaded." action={<button className="button button-secondary" onClick={() => void query.refetch()}>Retry</button>} /> : rows.length ? <div className="table-scroll"><table><thead><tr><th>Incident ID</th><th>Vehicle</th><th>Incident type</th><th>Severity</th><th>Created</th><th>Events</th><th>Assigned to</th><th>Status</th><th /></tr></thead><tbody>{rows.map((incident) => <tr key={incident.id}><td><button className="vehicle-link" onClick={() => { setSelected(incident); setNote(incident.notes ?? ''); setIncidentAssignee(incident.assignedTo ?? '') }}>{incident.id}</button></td><td>{incident.vehicleId}</td><td>{incident.type}</td><td><StatusPill plain>{incident.severity}</StatusPill></td><td>{formatDistanceToNow(parseISO(incident.createdAt), { addSuffix: true })}</td><td>{incident.correlatedEvents}</td><td>{incident.assignedTo ?? 'Unassigned'}</td><td><StatusPill plain>{incident.status}</StatusPill></td><td><button className="row-action" aria-label={`View ${incident.id}`} onClick={() => { setSelected(incident); setNote(incident.notes ?? ''); setIncidentAssignee(incident.assignedTo ?? '') }}><ChevronRight size={17} /></button></td></tr>)}</tbody></table></div> : <StatePanel kind="empty" title="No incidents yet" description="Correlated events will appear here when an investigation is created." />}</section>
      {selected && (
        <div className="side-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null) }}>
          <aside className="detail-drawer">
            <button className="drawer-close" aria-label="Close incident detail" onClick={() => setSelected(null)}><X size={18} /></button>
            <div className="eyebrow">INCIDENT · {selected.id}</div>
            <h2>{selected.type}</h2>
            <StatusPill plain>{selected.status}</StatusPill>
            <div className="drawer-section">
              <h3>Incident summary</h3>
              <p>{selected.summary}</p>
              <div className="detail-line"><span>Vehicle</span><strong>{selected.vehicleId}</strong></div>
              <div className="detail-line"><span>Severity</span><StatusPill plain>{selected.severity}</StatusPill></div>
              <div className="detail-line"><span>Correlated events</span><strong>{selected.correlatedEvents}</strong></div>
              <div className="detail-line"><span>Assigned user</span><strong>{selected.assignedTo ?? 'Unassigned'}</strong></div>
            </div>
            <label className="field-label" htmlFor="incident-assignee">Assign incident</label>
            <div className="assign-row">
              <select id="incident-assignee" className="form-control" value={incidentAssignee} onChange={(event) => setIncidentAssignee(event.target.value)}>
                <option value="">Choose an operator</option><option>A. Nair</option><option>R. Shah</option><option>J. Gomez</option>
              </select>
              <button className="button button-secondary" disabled={!incidentAssignee} onClick={assignIncident}>Assign</button>
            </div>
            <div className="drawer-section">
              <h3>Investigation timeline</h3>
              <div className="timeline-item"><i /><div><strong>Incident created</strong><small>{formatDistanceToNow(parseISO(selected.createdAt), { addSuffix: true })}</small></div></div>
              <div className="timeline-item"><i /><div><strong>{selected.correlatedEvents} events correlated</strong><small>Based on vehicle and time proximity</small></div></div>
            </div>
            {selected.notes && <div className="drawer-section"><h3>Investigation notes</h3><p className="muted-copy">{selected.notes}</p></div>}
            <label className="field-label" htmlFor="incident-note">Add an investigation note</label>
            <textarea id="incident-note" className="form-control textarea-control" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Capture findings for your team…" />
            <button className="button button-secondary full-button" disabled={!note.trim()} onClick={saveNote}>Save note</button>
            <Link to="/alerts" className="button button-secondary full-button">Review related alerts <ChevronRight size={15} /></Link>
            {selected.status !== 'Resolved' && <button className="button button-primary full-button drawer-resolve" onClick={() => resolve(selected)}><Check size={15} /> Resolve incident</button>}
          </aside>
        </div>
      )}
    </div>
  )
}

function RoutesPage() {
  const routesQuery = useQuery({ queryKey: ['routes'], queryFn: fleetApi.routes, enabled: dataMode === 'api' })
  const deliveriesQuery = useQuery({ queryKey: ['deliveries'], queryFn: fleetApi.deliveries, enabled: dataMode === 'api' })
  const routes = routesQuery.data ?? []
  const deliveries = deliveriesQuery.data ?? []
  const loading = routesQuery.isLoading || deliveriesQuery.isLoading
  const failed = routesQuery.isError || deliveriesQuery.isError

  return (
    <div className="page-content">
      <PageTitle eyebrow="ROUTE EXECUTION" title="Routes & deliveries" description="Track planned journeys, checkpoints and delivery progress only when actual route data is available." />
      {loading ? <StatePanel kind="loading" title="Checking route data" description="Looking for connected routes and deliveries…" /> : failed ? <StatePanel kind="error" title="Route data unavailable" description="The configured route or delivery service could not be reached." action={<button className="button button-secondary" onClick={() => { void routesQuery.refetch(); void deliveriesQuery.refetch() }}>Retry</button>} /> : routes.length || deliveries.length ? (
        <>
          {routes.length > 0 && <section className="panel table-panel"><div className="table-toolbar"><div className="table-count">{routes.length} active or planned routes</div></div><div className="table-scroll"><table><thead><tr><th>Route ID</th><th>Vehicle</th><th>Origin</th><th>Destination</th><th>Status</th><th>ETA</th><th>Deviation</th></tr></thead><tbody>{routes.map((route) => <tr key={route.id}><td className="table-primary">{route.id}</td><td>{route.vehicleId}</td><td>{route.origin}</td><td>{route.destination}</td><td><StatusPill>{route.status}</StatusPill></td><td>{route.eta ? formatDistanceToNow(parseISO(route.eta), { addSuffix: true }) : 'Not provided'}</td><td>{route.deviationMeters !== undefined ? `${route.deviationMeters} m` : 'Not measured'}</td></tr>)}</tbody></table></div></section>}
          {deliveries.length > 0 && <section className="panel table-panel"><div className="table-toolbar"><div className="table-count">{deliveries.length} deliveries</div></div><div className="table-scroll"><table><thead><tr><th>Delivery ID</th><th>Route</th><th>Status</th><th>ETA</th></tr></thead><tbody>{deliveries.map((delivery) => <tr key={delivery.id}><td className="table-primary">{delivery.id}</td><td>{delivery.routeId}</td><td><StatusPill>{delivery.status}</StatusPill></td><td>{delivery.eta ? formatDistanceToNow(parseISO(delivery.eta), { addSuffix: true }) : 'Not provided'}</td></tr>)}</tbody></table></div></section>}
        </>
      ) : <section className="panel unavailable-panel"><div className="unavailable-icon"><Boxes size={25} /></div><StatusPill tone="warning">Feature unavailable</StatusPill><h2>Route data isn’t connected yet</h2><p>This workspace has no verified route or delivery feed. Route plans, ETAs, checkpoints and deviations will appear here once your backend provides actual route data.</p><div className="unavailable-detail"><span><Check size={15} /> No sample routes shown as live data</span><span><Check size={15} /> Delivery metrics remain hidden until available</span></div><Link to="/health" className="button button-secondary">View integration status <ChevronRight size={15} /></Link></section>}
    </div>
  )
}

function AnalyticsPage() {
  const toast = useToast()
  const [range, setRange] = useState('Last 7 days')
  const series = range === 'Today' ? activitySeries : range === 'Last 7 days' ? weeklyActivitySeries : monthlyActivitySeries
  const exportCsv = () => {
    const csv = ['time,active_vehicles,exceptions', ...series.map((row) => `${row.time},${row.active},${row.alerts}`)].join('\n')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    link.download = `logiscope-analytics-${range.toLowerCase().replaceAll(' ', '-')}-demo.csv`
    link.click()
    URL.revokeObjectURL(link.href)
    toast.success('Export completed', 'Your analytics CSV has been downloaded.')
  }
  return <div className="page-content"><PageTitle eyebrow="OPERATIONAL TRENDS" title="Analytics" description="Explore fleet activity and exception patterns. Data shown is deterministic demonstration data." actions={<><select className="select-control" value={range} onChange={(event) => setRange(event.target.value)} aria-label="Analytics time range"><option>Last 7 days</option><option>Last 30 days</option><option>Today</option></select><button className="button button-primary" onClick={exportCsv}><Download size={15} /> Export CSV</button></>} /><div className="analytics-banner"><Activity size={16} /><span>Analytics are based on demo data; route deviation and delivery delay metrics require connected route data.</span></div><div className="analytics-grid"><section className="panel analytics-card"><div className="panel-heading"><div><h2>Fleet activity trend</h2><p>{range} · vehicles reporting by time</p></div></div><div className="analytics-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={series}><CartesianGrid stroke="#edf0f3" vertical={false} /><XAxis dataKey="time" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#8a94a2' }} /><YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#8a94a2' }} /><Tooltip /><Area dataKey="active" name="Active vehicles" type="monotone" stroke="#14b8a6" fill="#14b8a6" fillOpacity={0.12} /></AreaChart></ResponsiveContainer></div></section><section className="panel analytics-card"><div className="panel-heading"><div><h2>Exceptions by severity</h2><p>Current distribution</p></div></div><div className="analytics-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={severitySeries} layout="vertical" margin={{ left: 10 }}><CartesianGrid stroke="#edf0f3" horizontal={false} /><XAxis type="number" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#8a94a2' }} /><YAxis type="category" dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#687484' }} width={74} /><Tooltip /><Bar dataKey="value" name="Alerts" radius={[0, 5, 5, 0]}>{severitySeries.map((entry) => <Cell key={entry.name} fill={entry.color} />)}</Bar></BarChart></ResponsiveContainer></div></section><section className="panel analytics-card"><div className="panel-heading"><div><h2>GPS reliability</h2><p>Available telemetry only</p></div></div><div className="reliability-stat"><strong>94.8<span>%</span></strong><div className="reliability-bar"><i /></div><p>Positions within 25 m accuracy in demo sample</p></div></section><section className="panel analytics-card"><div className="panel-heading"><div><h2>Unavailable metrics</h2><p>Requires additional data capabilities</p></div></div><div className="unavailable-metrics"><div><span>Average dwell time</span><StatusPill tone="neutral">Not available</StatusPill></div><div><span>Route deviations</span><StatusPill tone="neutral">Not available</StatusPill></div><div><span>Delivery delays</span><StatusPill tone="neutral">Not available</StatusPill></div></div></section></div></div>
}

function HealthPage() {
  const query = useQuery({ queryKey: ['system-health'], queryFn: fleetApi.systemHealth })
  const toast = useToast()
  return <div className="page-content"><PageTitle eyebrow="INTEGRATION STATUS" title="System health" description="Connection and processing status reported by configured services." actions={<button className="button button-secondary" onClick={() => { void query.refetch(); toast.info('Refresh started', 'Checking available service status.') }}><Activity size={15} /> Refresh status</button>} />{dataMode === 'mock' && <div className="system-demo-banner"><div className="system-demo-icon"><WifiOff size={20} /></div><div><strong>DEMO MODE — LIVE PIPELINE NOT CONNECTED</strong><p>Live processing indicators are intentionally unavailable until a backend and Condense pipeline are configured.</p></div></div>}{query.isLoading ? <StatePanel kind="loading" title="Checking system health" description="Loading integration status…" /> : query.isError ? <StatePanel kind="error" title="Health status unavailable" description="The configured health endpoint could not be reached." action={<button className="button button-secondary" onClick={() => void query.refetch()}>Retry</button>} /> : <><div className="health-grid"><HealthCard title="Backend connectivity" connected={query.data?.backendConnected ?? false} detail={dataMode === 'mock' ? 'API is not configured in mock mode' : 'Status returned by the health endpoint'} /><HealthCard title="Condense connection" connected={query.data?.condenseConnected ?? false} detail={query.data?.condenseConnected ? 'Connected status reported by backend' : 'No event processor connection reported'} /><HealthCard title="Pipeline status" connected={query.data?.pipelineStatus === 'healthy'} detail={query.data?.pipelineStatus === 'healthy' ? 'Healthy status reported by backend' : 'Live pipeline not connected'} /></div><section className="panel system-info-panel"><div className="panel-heading"><div><h2>Processing metrics</h2><p>Metrics are populated by the backend integration.</p></div><StatusPill tone="neutral">Not measured</StatusPill></div><div className="system-metric-grid">{[['Last processed event', query.data?.lastProcessedEvent ?? 'Unavailable'], ['Events processed', query.data?.eventsProcessed?.toLocaleString() ?? 'Unavailable'], ['Invalid events', query.data?.invalidEvents?.toLocaleString() ?? 'Unavailable'], ['Alerts generated', query.data?.alertsGenerated?.toLocaleString() ?? 'Unavailable'], ['Processing latency', query.data?.latencyMs ? `${query.data.latencyMs} ms` : 'Unavailable'], ['Output failures', 'Unavailable']].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div></section><div className="integration-footnote"><CircleHelp size={16} /><span>Configure <code>VITE_DATA_MODE=api</code> and <code>VITE_API_BASE_URL</code> after deploying your FastAPI service. No WebSocket endpoint is assumed.</span></div></>}</div>
}

function HealthCard({ title, connected, detail }: { title: string; connected: boolean; detail: string }) {
  return <section className="panel health-card"><div className={`health-symbol ${connected ? 'health-connected' : 'health-disconnected'}`}>{connected ? <Check size={18} /> : <WifiOff size={18} />}</div><div className="health-heading"><strong>{title}</strong><StatusPill tone={connected ? 'success' : 'warning'}>{connected ? 'Connected' : 'Not connected'}</StatusPill></div><p>{detail}</p></section>
}

function SettingsPage() {
  const toast = useToast()
  const [duration, setDuration] = useState('6000')
  const [routine, setRoutine] = useState(true)
  const [sound, setSound] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(false)
  const save = () => {
    toast.configure({ duration: Number(duration), routineEnabled: routine, reducedMotion, soundEnabled: sound })
    toast.success('Settings updated', 'Your notification preferences have been saved for this session.')
  }
  return <div className="page-content"><PageTitle eyebrow="WORKSPACE PREFERENCES" title="Settings" description="Manage display and notification preferences for your operations workspace." actions={<button className="button button-primary" onClick={save}>Save preferences</button>} /><div className="settings-layout"><div className="settings-nav"><a className="settings-nav-active" href="#profile">Profile</a><a href="#notifications">Notifications</a><a href="#display">Display</a><a href="#fleet">Fleet configuration</a><a href="#zones">Zone defaults</a></div><div className="settings-content"><section className="panel settings-section" id="profile"><div className="settings-section-head"><div><h2>Profile</h2><p>Your workspace identity and role.</p></div></div><div className="profile-settings"><div className="profile-avatar large-avatar">AM</div><div><strong>Alex Morgan</strong><span>alex.morgan@northstar.example</span><small>Fleet manager · Northstar Logistics</small></div><button className="button button-secondary" onClick={() => toast.info('Profile details', 'Profile editing is available when authentication is connected.')}>Edit profile</button></div></section><section className="panel settings-section" id="notifications"><div className="settings-section-head"><div><h2>Notifications</h2><p>Choose how operational feedback appears in the workspace.</p></div></div><ToggleRow title="Routine toast notifications" description="Show confirmations and informational updates." checked={routine} onChange={setRoutine} /><div className="setting-row"><div><strong>Toast duration</strong><p>Default visibility for routine notifications.</p></div><select className="select-control" value={duration} onChange={(event) => setDuration(event.target.value)} aria-label="Toast duration"><option value="5000">5 seconds</option><option value="6000">6 seconds</option><option value="7000">7 seconds</option></select></div><ToggleRow title="Notification sound" description="Play a sound for urgent alert feedback. Disabled by default." checked={sound} onChange={setSound} /><ToggleRow title="Reduced motion" description="Minimise interface transitions and movement." checked={reducedMotion} onChange={setReducedMotion} /></section><section className="panel settings-section" id="display"><div className="settings-section-head"><div><h2>Display preferences</h2><p>Regional conventions for timestamps and distance.</p></div></div><div className="setting-row"><div><strong>Time zone</strong><p>Used for timestamps across your workspace.</p></div><select className="select-control" aria-label="Time zone" defaultValue="Asia/Kolkata"><option>Asia/Kolkata</option><option>UTC</option><option>America/Los_Angeles</option></select></div><div className="setting-row"><div><strong>Distance units</strong><p>Used for speed, radius and GPS accuracy.</p></div><select className="select-control" aria-label="Distance units" defaultValue="Metric"><option>Metric</option><option>Imperial</option></select></div></section><section className="panel settings-section" id="fleet"><div className="settings-section-head"><div><h2>Fleet configuration</h2><p>Operational data capabilities reported by the current source.</p></div><StatusPill tone="warning">Demo configuration</StatusPill></div><div className="capability-chips">{Object.entries(demoCapabilities).map(([key, enabled]) => <span key={key} className={enabled ? 'capability-on' : 'capability-off'}><i />{key.replace(/([A-Z])/g, ' $1').replace(/^./, (value) => value.toUpperCase())}: {enabled ? 'Available' : 'Not available'}</span>)}</div></section><section className="panel settings-section" id="zones"><div className="settings-section-head"><div><h2>Zone defaults</h2><p>Default behaviour for new operational boundaries.</p></div></div><div className="setting-row"><div><strong>Default zone category</strong><p>Applied when creating a geofence.</p></div><select className="select-control" aria-label="Default zone category"><option>Delivery</option><option>Warehouse</option><option>Restricted</option><option>Temporary</option></select></div></section></div></div><div className="settings-save-mobile"><button className="button button-primary" onClick={save}>Save preferences</button></div></div>
}

function ToggleRow({ title, description, checked, onChange }: { title: string; description: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <div className="setting-row"><div><strong>{title}</strong><p>{description}</p></div><button type="button" role="switch" aria-checked={checked} className={`toggle-switch ${checked ? 'toggle-on' : ''}`} onClick={() => onChange(!checked)}><span /></button></div>
}

export default FleetApp
