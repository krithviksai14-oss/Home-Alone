import { useState } from "react";
import { Bell, Save, Settings } from "lucide-react";

export default function SettingsPanel({ apiBase, settings, onSettingsSaved }) {
  const [form, setForm] = useState(settings);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [notifPermission, setNotifPermission] = useState(
    typeof window !== "undefined" && "Notification" in window
      ? Notification.permission
      : "unsupported"
  );

  const requestNotificationPermission = async () => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    try {
      const perm = await Notification.requestPermission();
      setNotifPermission(perm);
    } catch {
      // Ignore permission errors
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch(`${apiBase}/settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Could not save settings.");
      }
      onSettingsSaved?.(data.settings);
      setMessage("Security settings saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="panel settings-panel" id="settings">
      <div className="panel-heading">
        <div>
          <h3>
            <Settings size={19} /> Security &amp; AI Settings
          </h3>
          <p>Tune face recognition sensitivity, cooldowns, and visitor alert channels</p>
        </div>
      </div>

      <form onSubmit={handleSave} className="settings-grid">
        <div className="setting-item">
          <label>Camera Location Name</label>
          <input
            type="text"
            className="input-field"
            value={form.camera_name || ""}
            onChange={(e) => setForm({ ...form, camera_name: e.target.value })}
            maxLength={80}
          />
        </div>

        <div className="setting-item">
          <label>
            Face Match Distance Threshold:{" "}
            <strong>{Number(form.recognition_threshold ?? 0.52).toFixed(2)}</strong>
          </label>
          <input
            type="range"
            min="0.35"
            max="0.68"
            step="0.01"
            value={form.recognition_threshold ?? 0.52}
            onChange={(e) =>
              setForm({ ...form, recognition_threshold: parseFloat(e.target.value) })
            }
          />
          <small>Lower = stricter family match; higher = more lenient</small>
        </div>

        <div className="setting-item">
          <label>
            Event Logging Cooldown:{" "}
            <strong>{form.event_cooldown_seconds ?? 12}s</strong>
          </label>
          <input
            type="range"
            min="3"
            max="60"
            step="1"
            value={form.event_cooldown_seconds ?? 12}
            onChange={(e) =>
              setForm({ ...form, event_cooldown_seconds: parseInt(e.target.value, 10) })
            }
          />
          <small>Minimum seconds before logging the same person again</small>
        </div>

        <div className="setting-toggles">
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={Boolean(form.auto_snapshot)}
              onChange={(e) => setForm({ ...form, auto_snapshot: e.target.checked })}
            />
            <span>Auto-capture JPEG snapshot on detection</span>
          </label>

          <label className="toggle-row">
            <input
              type="checkbox"
              checked={Boolean(form.audio_alerts)}
              onChange={(e) => setForm({ ...form, audio_alerts: e.target.checked })}
            />
            <span>Play audio chime when unknown visitor is detected</span>
          </label>

          <div className="toggle-row-action">
            <label className="toggle-row">
              <input
                type="checkbox"
                checked={Boolean(form.browser_notifications)}
                onChange={(e) =>
                  setForm({ ...form, browser_notifications: e.target.checked })
                }
              />
              <span>Browser desktop alerts ({notifPermission})</span>
            </label>
            {notifPermission === "default" && (
              <button
                type="button"
                className="btn-mini"
                onClick={requestNotificationPermission}
              >
                <Bell size={12} /> Enable
              </button>
            )}
          </div>
        </div>

        <div className="settings-actions">
          <button type="submit" className="btn-primary compact-btn" disabled={saving}>
            <Save size={14} /> {saving ? "Saving..." : "Save Settings"}
          </button>
          {message && <span className="text-green setting-feedback">{message}</span>}
          {error && <span className="text-red setting-feedback">{error}</span>}
        </div>
      </form>
    </section>
  );
}
