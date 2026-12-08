import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Bell,
  Camera,
  Clock,
  Eye,
  Home,
  LayoutDashboard,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Trash2,
  UserCheck,
  Users,
  UserX,
  X,
} from "lucide-react";
import "./App.css";
import CameraMonitorPanel from "./CameraMonitorPanel";
import FamilyMembersPanel from "./FamilyMembersPanel";
import SettingsPanel from "./SettingsPanel";
import { playAlertChime, triggerBrowserNotification } from "./alerts";

const API = import.meta.env.VITE_API_URL || "/api";

const DEFAULT_SETTINGS = {
  camera_name: "Main Entrance",
  recognition_threshold: 0.52,
  event_cooldown_seconds: 12,
  browser_notifications: true,
  audio_alerts: true,
  auto_snapshot: true,
};

function resolveMediaUrl(urlOrPath) {
  if (!urlOrPath) return null;
  if (urlOrPath.startsWith("http://") || urlOrPath.startsWith("https://")) {
    return urlOrPath;
  }
  if (urlOrPath.startsWith("/api/")) {
    return urlOrPath;
  }
  return `${API}/snapshots/${urlOrPath}`;
}

function App() {
  const [health, setHealth] = useState(null);
  const [events, setEvents] = useState([]);
  const [familyMembers, setFamilyMembers] = useState([]);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [localCameraStatus, setLocalCameraStatus] = useState("checking");
  const [localPersonCount, setLocalPersonCount] = useState(0);
  const [liveBrowserCount, setLiveBrowserCount] = useState(0);
  const [aiEngineStatus, setAiEngineStatus] = useState("standby");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeNav, setActiveNav] = useState("dashboard");

  // Filters & modals
  const [eventFilter, setEventFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeAlert, setActiveAlert] = useState(null);
  const [previewModal, setPreviewModal] = useState(null);

  const loadDashboardData = useCallback(async () => {
    try {
      const [healthRes, eventsRes, membersRes, settingsRes] = await Promise.all([
        fetch(`${API}/health`),
        fetch(`${API}/events?limit=100`),
        fetch(`${API}/family-members`),
        fetch(`${API}/settings`),
      ]);

      if (!healthRes.ok) {
        throw new Error("Backend health check failed");
      }

      const healthData = await healthRes.json();
      setHealth(healthData);
      setError("");

      if (eventsRes.ok) {
        const eventsData = await eventsRes.json();
        setEvents(eventsData.events || []);
      }

      if (membersRes.ok) {
        const membersData = await membersRes.json();
        setFamilyMembers(membersData.members || []);
      }

      if (settingsRes.ok) {
        const settingsData = await settingsRes.json();
        if (settingsData.settings) {
          setSettings((prev) => ({ ...prev, ...settingsData.settings }));
        }
      }
    } catch {
      setError("Cannot connect to backend API. Please verify the server is running.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLocalCameraMetrics = useCallback(async () => {
    if (!health?.local_camera_available) {
      setLocalCameraStatus("browser_only");
      return;
    }
    try {
      const [statusRes, countRes] = await Promise.all([
        fetch(`${API}/camera/status`),
        fetch(`${API}/camera/person-count`),
      ]);
      if (statusRes.ok) {
        const statusData = await statusRes.json();
        setLocalCameraStatus(statusData.status || "offline");
      }
      if (countRes.ok) {
        const countData = await countRes.json();
        setLocalPersonCount(Number(countData.person_count) || 0);
      }
    } catch {
      setLocalCameraStatus("offline");
    }
  }, [health?.local_camera_available]);

  useEffect(() => {
    const initialTimer = setTimeout(() => {
      void loadDashboardData();
    }, 0);
    const dashboardInterval = setInterval(loadDashboardData, 15000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(dashboardInterval);
    };
  }, [loadDashboardData]);

  useEffect(() => {
    if (health?.local_camera_available) {
      const initialTimer = setTimeout(() => {
        void loadLocalCameraMetrics();
      }, 0);
      const camInterval = setInterval(loadLocalCameraMetrics, 3000);
      return () => {
        clearTimeout(initialTimer);
        clearInterval(camInterval);
      };
    }
  }, [health?.local_camera_available, loadLocalCameraMetrics]);

  const handleEventLogged = useCallback((newEvent) => {
    if (!newEvent) return;
    setEvents((prev) => [newEvent, ...prev.filter((e) => e._id !== newEvent._id)].slice(0, 100));
  }, []);

  const handleIntruderAlert = useCallback(
    (event) => {
      setActiveAlert(event);
      if (settings.audio_alerts) {
        playAlertChime();
      }
      if (settings.browser_notifications) {
        triggerBrowserNotification(
          "Home Alone Security Alert",
          `Unknown visitor detected at ${event.camera_name || "Main Entrance"}.`,
          resolveMediaUrl(event.snapshot_url || event.snapshot_path)
        );
      }
    },
    [settings.audio_alerts, settings.browser_notifications]
  );

  const handleDeleteEvent = async (eventId) => {
    try {
      const res = await fetch(`${API}/events/${eventId}`, { method: "DELETE" });
      if (res.ok) {
        setEvents((prev) => prev.filter((e) => e._id !== eventId));
      }
    } catch (err) {
      console.error("Delete event error:", err);
    }
  };

  const handleClearEvents = async () => {
    if (!window.confirm("Clear all recorded security events?")) return;
    try {
      const res = await fetch(`${API}/events`, { method: "DELETE" });
      if (res.ok) {
        setEvents([]);
        setActiveAlert(null);
      }
    } catch (err) {
      console.error("Clear events error:", err);
    }
  };

  const knownCount = useMemo(
    () => events.filter((e) => e.event_type === "known_person").length,
    [events]
  );
  const unknownCount = useMemo(
    () => events.filter((e) => e.event_type === "unknown_person").length,
    [events]
  );

  const filteredEvents = useMemo(() => {
    return events.filter((event) => {
      if (eventFilter !== "all" && event.event_type !== eventFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchPerson = (event.person_name || "").toLowerCase().includes(q);
        const matchCamera = (event.camera_name || "").toLowerCase().includes(q);
        return matchPerson || matchCamera;
      }
      return true;
    });
  }, [events, eventFilter, searchQuery]);

  const currentPersonCount = Math.max(liveBrowserCount, localPersonCount);

  const storageLabel =
    health?.storage_mode === "mongodb"
      ? "MongoDB Connected"
      : health?.storage_mode === "vercel_blob"
      ? "Vercel Blob Storage"
      : health?.storage_mode === "local_json"
      ? "Local JSON Storage"
      : "Checking";

  const formatTime = (value) => {
    if (!value) return "Time unavailable";
    return new Date(value).toLocaleString();
  };

  const navItems = [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { id: "camera", label: "Camera Monitoring", icon: Camera },
    { id: "visitors", label: "Recent Activity", icon: Users },
    { id: "events", label: "Security Events", icon: Activity },
    { id: "members", label: "Family Members", icon: UserCheck },
    { id: "settings", label: "Settings", icon: Settings },
  ];

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">
            <Shield size={25} />
          </div>
          <div>
            <h2>HOME ALONE</h2>
            <span>SMART SECURITY</span>
          </div>
        </div>

        <div className="menu-label">MAIN MENU</div>

        <nav>
          {navItems.slice(0, 5).map(({ id, label, icon: Icon }) => (
            <a
              key={id}
              className={`menu-item ${activeNav === id ? "active" : ""}`}
              href={`#${id}`}
              onClick={() => setActiveNav(id)}
            >
              <Icon size={19} /> {label}
            </a>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <a
            className={`menu-item ${activeNav === "settings" ? "active" : ""}`}
            href="#settings"
            onClick={() => setActiveNav("settings")}
          >
            <Settings size={19} /> Settings
          </a>

          <div className="system-card">
            <div className="system-dot"></div>
            <div>
              <strong>AI Security System</strong>
              <span>{familyMembers.length} authorized faces</span>
            </div>
          </div>
        </div>
      </aside>

      <main className="main-content" id="dashboard">
        <header className="topbar">
          <div>
            <p className="welcome">AI SMART HOME SECURITY</p>
            <h1>Security Dashboard</h1>
          </div>

          <div className="top-actions">
            <button
              className="icon-button"
              onClick={() => loadDashboardData()}
              title="Refresh dashboard"
            >
              <RefreshCw size={18} />
            </button>

            <div className="profile">
              <div className="avatar">HA</div>
              <div>
                <strong>Home Admin</strong>
                <span>Administrator</span>
              </div>
            </div>
          </div>
        </header>

        {error && <div className="error-banner">{error}</div>}

        {activeAlert && (
          <div className="intruder-alert-banner">
            <div className="intruder-alert-left">
              <div className="intruder-alert-icon">
                <ShieldAlert size={22} />
              </div>
              <div>
                <strong>SECURITY ALERT: Unknown Visitor Detected</strong>
                <span>
                  Location: {activeAlert.camera_name || "Main Entrance"} ·{" "}
                  {formatTime(activeAlert.created_at)}
                </span>
              </div>
            </div>

            <div className="intruder-alert-actions">
              {(activeAlert.snapshot_url || activeAlert.snapshot_path) && (
                <button
                  type="button"
                  className="btn-mini"
                  onClick={() =>
                    setPreviewModal({
                      url: resolveMediaUrl(
                        activeAlert.snapshot_url || activeAlert.snapshot_path
                      ),
                      title: `Unknown Visitor · ${formatTime(activeAlert.created_at)}`,
                    })
                  }
                >
                  <Eye size={13} /> View Snapshot
                </button>
              )}
              <button
                type="button"
                className="btn-mini"
                onClick={() => setActiveAlert(null)}
              >
                <X size={13} /> Dismiss
              </button>
            </div>
          </div>
        )}

        <section className="status-banner">
          <div className="status-left">
            <div className="status-shield">
              <Shield size={28} />
            </div>
            <div>
              <h3>Home Security Overview</h3>
              <p>
                {loading
                  ? "Checking system connection..."
                  : error
                  ? "Backend connection unavailable"
                  : `Connected (${storageLabel}) · ${familyMembers.length} registered family members`}
              </p>
            </div>
          </div>

          <span className={`status-pill ${health ? "online" : "offline"}`}>
            <span className="small-dot"></span>
            {health ? "SYSTEM ONLINE" : "BACKEND OFFLINE"}
          </span>
        </section>

        <section className="stats-grid">
          <div className="stat-card">
            <div className="stat-icon purple">
              <Activity />
            </div>
            <p>Total Events</p>
            <h2>{events.length}</h2>
            <span>Recorded security events</span>
          </div>

          <div className="stat-card">
            <div className="stat-icon green">
              <UserCheck />
            </div>
            <p>Known Persons</p>
            <h2>{knownCount}</h2>
            <span>Recognized family arrivals</span>
          </div>

          <div className="stat-card">
            <div className="stat-icon red">
              <UserX />
            </div>
            <p>Unknown Visitors</p>
            <h2>{unknownCount}</h2>
            <span>Unrecognized visitor alerts</span>
          </div>

          <div className="stat-card">
            <div className="stat-icon blue">
              <Users />
            </div>
            <p>People Detected Now</p>
            <h2>{currentPersonCount}</h2>
            <span>Live AI detection count</span>
          </div>
        </section>

        <section className="content-grid">
          <CameraMonitorPanel
            apiBase={API}
            familyMembers={familyMembers}
            settings={settings}
            localCameraAvailable={Boolean(health?.local_camera_available)}
            localCameraStatus={localCameraStatus}
            localPersonCount={localPersonCount}
            onLivePersonCount={setLiveBrowserCount}
            onEventLogged={handleEventLogged}
            onIntruderAlert={handleIntruderAlert}
            onAiStatusChange={setAiEngineStatus}
          />

          <div className="panel activity-panel" id="visitors">
            <div className="panel-heading">
              <div>
                <h3>
                  <Bell size={19} /> Recent Activity
                </h3>
                <p>Latest security detections &amp; snapshots</p>
              </div>
            </div>

            <div className="activity-list">
              {events.length === 0 ? (
                <div className="empty-state">
                  <ShieldAlert size={34} />
                  <strong>No security events yet</strong>
                  <span>
                    Start the AI camera or analyze a test photo to record events.
                  </span>
                </div>
              ) : (
                events.slice(0, 6).map((event, index) => {
                  const snapUrl = resolveMediaUrl(
                    event.snapshot_url || event.snapshot_path
                  );
                  return (
                    <div className="activity-item" key={event._id || index}>
                      <div className={`activity-icon ${event.event_type}`}>
                        {event.event_type === "known_person" ? (
                          <UserCheck size={18} />
                        ) : event.event_type === "unknown_person" ? (
                          <UserX size={18} />
                        ) : (
                          <Users size={18} />
                        )}
                      </div>

                      <div className="activity-info">
                        <strong>{event.person_name || "Unknown"}</strong>
                        <span>{event.event_type?.replaceAll("_", " ")}</span>
                        <small>{formatTime(event.created_at)}</small>
                      </div>

                      {snapUrl && (
                        <img
                          src={snapUrl}
                          alt="Snapshot"
                          className="activity-thumb"
                          onClick={() =>
                            setPreviewModal({
                              url: snapUrl,
                              title: `${event.person_name} · ${formatTime(
                                event.created_at
                              )}`,
                            })
                          }
                        />
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </section>

        <section className="panel events-panel" id="events">
          <div className="panel-heading wrap-heading">
            <div>
              <h3>
                <Clock size={19} /> Security Event History
              </h3>
              <p>Stored events ({storageLabel})</p>
            </div>

            <div className="events-toolbar">
              <div className="filter-pills">
                {[
                  { key: "all", label: "All" },
                  { key: "known_person", label: "Known" },
                  { key: "unknown_person", label: "Unknown" },
                  { key: "person_detected", label: "Person Detected" },
                ].map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    className={`filter-pill ${
                      eventFilter === tab.key ? "active" : ""
                    }`}
                    onClick={() => setEventFilter(tab.key)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="search-box">
                <Search size={14} />
                <input
                  type="text"
                  placeholder="Search person or camera..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              {events.length > 0 && (
                <button
                  type="button"
                  className="btn-mini danger"
                  onClick={handleClearEvents}
                >
                  <Trash2 size={13} /> Clear
                </button>
              )}
            </div>
          </div>

          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>PERSON</th>
                  <th>EVENT TYPE</th>
                  <th>CAMERA</th>
                  <th>CONFIDENCE</th>
                  <th>SNAPSHOT</th>
                  <th>DATE &amp; TIME</th>
                  <th>ACTION</th>
                </tr>
              </thead>

              <tbody>
                {filteredEvents.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="no-data">
                      No matching security events found.
                    </td>
                  </tr>
                ) : (
                  filteredEvents.map((event, index) => {
                    const snapUrl = resolveMediaUrl(
                      event.snapshot_url || event.snapshot_path
                    );
                    return (
                      <tr key={event._id || index}>
                        <td>{event.person_name || "Unknown"}</td>
                        <td>
                          <span className={`event-tag ${event.event_type}`}>
                            {event.event_type?.replaceAll("_", " ")}
                          </span>
                        </td>
                        <td>{event.camera_name || "Main Entrance"}</td>
                        <td>
                          {typeof event.confidence === "number"
                            ? `${(event.confidence * 100).toFixed(1)}%`
                            : "—"}
                        </td>
                        <td>
                          {snapUrl ? (
                            <button
                              type="button"
                              className="btn-mini"
                              onClick={() =>
                                setPreviewModal({
                                  url: snapUrl,
                                  title: `${event.person_name} · ${formatTime(
                                    event.created_at
                                  )}`,
                                })
                              }
                            >
                              <Eye size={12} /> View
                            </button>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>{formatTime(event.created_at)}</td>
                        <td>
                          {event._id && (
                            <button
                              type="button"
                              className="btn-mini danger"
                              onClick={() => handleDeleteEvent(event._id)}
                              title="Delete event"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bottom-grid" id="members">
          <div className="panel info-panel">
            <div className="panel-heading">
              <div>
                <h3>
                  <Users size={19} /> Registered Family Members
                </h3>
                <p>Register authorized faces for automatic AI recognition</p>
              </div>
            </div>

            <FamilyMembersPanel
              apiBase={API}
              members={familyMembers}
              onMembersChanged={loadDashboardData}
              onPreviewImage={setPreviewModal}
            />
          </div>

          <div className="panel info-panel">
            <h3>
              <Home size={19} /> System Architecture &amp; Status
            </h3>

            <div className="system-row">
              <span>Flask REST API</span>
              <strong className={health ? "text-green" : "text-red"}>
                {health ? "Connected" : "Disconnected"}
              </strong>
            </div>

            <div className="system-row">
              <span>Storage Engine</span>
              <strong className="text-green">{storageLabel}</strong>
            </div>

            <div className="system-row">
              <span>AI Vision Engine</span>
              <strong
                className={
                  aiEngineStatus === "ready"
                    ? "text-green"
                    : aiEngineStatus === "error"
                    ? "text-red"
                    : "text-orange"
                }
              >
                {aiEngineStatus === "ready"
                  ? "COCO-SSD + Face-API Ready"
                  : aiEngineStatus === "loading"
                  ? "Loading AI Models..."
                  : aiEngineStatus === "error"
                  ? "Model Load Error"
                  : "Standby (Loads on Start)"}
              </strong>
            </div>

            <div className="system-row">
              <span>Registered Family Faces</span>
              <strong className="text-green">
                {familyMembers.filter((m) => m.face_registered).length} /{" "}
                {familyMembers.length} Indexed
              </strong>
            </div>

            <div className="system-row">
              <span>Local YOLOv8 Camera</span>
              <strong
                className={
                  localCameraStatus === "live" ? "text-green" : "text-orange"
                }
              >
                {health?.local_camera_available
                  ? localCameraStatus
                  : "Browser AI Camera Mode"}
              </strong>
            </div>

            <div className="system-row">
              <span>Deployment Environment</span>
              <strong className="text-green">
                {health?.environment === "vercel" ? "Vercel Cloud" : "Local Dev"}
              </strong>
            </div>
          </div>
        </section>

        <SettingsPanel
          key={JSON.stringify(settings)}
          apiBase={API}
          settings={settings}
          onSettingsSaved={setSettings}
        />

        <footer>
          HOME ALONE AI SECURITY SYSTEM <span>•</span> SMART HOME SURVEILLANCE
        </footer>
      </main>

      {previewModal && (
        <div className="modal-backdrop" onClick={() => setPreviewModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>{previewModal.title}</strong>
              <button
                type="button"
                className="icon-mini"
                onClick={() => setPreviewModal(null)}
              >
                <X size={16} />
              </button>
            </div>
            <img
              src={previewModal.url}
              alt={previewModal.title}
              className="modal-image"
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
